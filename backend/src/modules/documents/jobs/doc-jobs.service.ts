import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocJob, Prisma } from '@prisma/client';
import { hostname } from 'os';
import { PrismaService } from '../../../prisma';

/**
 * PostgreSQL tabanlı iş kuyruğu (kullanıcı kararı 2026-12-03: Redis yok).
 * - Talep: `FOR UPDATE SKIP LOCKED` — birden çok backend örneği aynı işi almaz.
 * - Yeniden deneme: RetryableJobError → üstel geri çekilme, maxAttempts sonra FAILED.
 * - Takılı iş: RUNNING ve kilit 10 dk'dan eski → yeniden kuyruğa.
 * - Hata metni kullanıcıya gösterilebilir özet; iç ayrıntı yalnız sunucu log'unda.
 * Test ortamında (NODE_ENV=test) zamanlayıcı çalışmaz; testler `drain()` çağırır.
 */
export class RetryableJobError extends Error { }
export class FinalJobError extends Error { }

export type JobHandler = (job: DocJob) => Promise<Prisma.InputJsonValue | void>;

type Db = Prisma.TransactionClient | PrismaService;

const STALE_MS = 10 * 60 * 1000;

@Injectable()
export class DocJobsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger('DocJobs');
    private readonly handlers = new Map<string, JobHandler>();
    private timer: NodeJS.Timeout | null = null;
    private busy = false;
    private readonly workerId = `${hostname()}:${process.pid}`;

    constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) { }

    register(type: string, handler: JobHandler) {
        this.handlers.set(type, handler);
    }

    onModuleInit() {
        const flag = this.config.get<string>('DOC_WORKER_ENABLED');
        const enabled = flag ? flag === 'true' : process.env.NODE_ENV !== 'test';
        if (!enabled) return;
        const every = Number(this.config.get<string>('DOC_WORKER_INTERVAL_MS') ?? 3000);
        this.timer = setInterval(() => void this.tick(), Math.max(500, every));
        this.timer.unref?.();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    private async tick() {
        if (this.busy) return;
        this.busy = true;
        try {
            await this.drain(20);
        } catch (e) {
            this.logger.error(`Kuyruk döngüsü hatası: ${(e as Error).message}`);
        } finally {
            this.busy = false;
        }
    }

    async enqueue(db: Db, input: { type: string; payload: Prisma.InputJsonValue; createdById?: string | null; maxAttempts?: number; runAfter?: Date }) {
        return db.docJob.create({
            data: {
                type: input.type, payload: input.payload, createdById: input.createdById ?? null,
                maxAttempts: input.maxAttempts ?? 5, runAfter: input.runAfter ?? new Date(),
            },
        });
    }

    private async claim(): Promise<DocJob | null> {
        await this.prisma.$executeRaw(Prisma.sql`
            UPDATE "DocJob" SET "status" = 'QUEUED', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = NOW()
            WHERE "status" = 'RUNNING' AND "lockedAt" < ${new Date(Date.now() - STALE_MS)}`);
        const rows = await this.prisma.$queryRaw<DocJob[]>(Prisma.sql`
            UPDATE "DocJob" SET "status" = 'RUNNING', "lockedAt" = NOW(), "lockedBy" = ${this.workerId},
                   "attempts" = "attempts" + 1, "updatedAt" = NOW()
            WHERE "id" = (
                SELECT "id" FROM "DocJob" WHERE "status" = 'QUEUED' AND "runAfter" <= NOW()
                ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1
            )
            RETURNING *`);
        return rows[0] ?? null;
    }

    /** Tek iş çalıştırır; iş yoksa false. */
    async runOnce(): Promise<boolean> {
        const job = await this.claim();
        if (!job) return false;
        const handler = this.handlers.get(job.type);
        try {
            if (!handler) throw new FinalJobError(`Tanımsız iş türü: ${job.type}`);
            const result = await handler(job);
            await this.prisma.docJob.update({
                where: { id: job.id },
                data: { status: 'DONE', progress: 100, result: result ?? Prisma.JsonNull, error: null, lockedAt: null, lockedBy: null, finishedAt: new Date() },
            });
        } catch (e) {
            const err = e as Error;
            const retry = err instanceof RetryableJobError && job.attempts < job.maxAttempts;
            const safe = err instanceof RetryableJobError || err instanceof FinalJobError ? err.message : 'İş beklenmeyen bir hatayla durdu';
            if (!(err instanceof RetryableJobError || err instanceof FinalJobError)) this.logger.error(`İş ${job.id} (${job.type}) hatası: ${err.stack ?? err.message}`);
            const backoffMs = Math.min(15 * 60_000, 2 ** job.attempts * 5_000);
            await this.prisma.docJob.update({
                where: { id: job.id },
                data: retry
                    ? { status: 'QUEUED', error: safe, lockedAt: null, lockedBy: null, runAfter: new Date(Date.now() + backoffMs) }
                    : { status: 'FAILED', error: safe, lockedAt: null, lockedBy: null, finishedAt: new Date() },
            });
            if (!retry) await this.onFinalFailure(job, safe);
        }
        return true;
    }

    private finalFailureHooks: Array<(job: DocJob, message: string) => Promise<void>> = [];
    onFinalFailureHook(fn: (job: DocJob, message: string) => Promise<void>) {
        this.finalFailureHooks.push(fn);
    }
    private async onFinalFailure(job: DocJob, message: string) {
        for (const fn of this.finalFailureHooks) {
            try { await fn(job, message); } catch (e) { this.logger.error(`Son hata kancası: ${(e as Error).message}`); }
        }
    }

    /** Kuyruktaki çalıştırılabilir işleri sırayla yürütür (testler ve zamanlayıcı). */
    async drain(max = 100): Promise<number> {
        let n = 0;
        while (n < max && (await this.runOnce())) n++;
        return n;
    }
}
