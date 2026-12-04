import { ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocJob, DocumentClassification, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import { DocJobsService, FinalJobError } from '../jobs/doc-jobs.service';
import { STORAGE_PROVIDER } from '../storage/storage.provider';
import type { StorageProvider } from '../storage/storage.provider';
import { DocumentPipelineService, NO_TEXT_MESSAGE, UNSUPPORTED_MESSAGE } from '../document-pipeline.service';
import { DocumentsService } from '../documents.service';
import type { RequestUser, UploadedDoc } from '../documents.service';
import { DocSettingsService } from '../doc-settings.service';
import { CLASSIFICATION_LABELS, canUseClassification } from '../document-access';
import { SUPPORTED_EXTENSIONS } from '../security/file-inspector';

export const JOB_TEMP_SCAN = 'DOC_TEMP_SCAN';
export const JOB_TEMP_EXTRACT = 'DOC_TEMP_EXTRACT';
export const JOB_COMPARE = 'DOC_COMPARE';

type Db = Prisma.TransactionClient | PrismaService;

const tempSelect = {
    id: true, fileName: true, extension: true, sizeBytes: true, sha256: true, classification: true,
    scanStatus: true, scanDetail: true, extractStatus: true, extractError: true, pageCount: true, charCount: true,
    expiresAt: true, createdAt: true,
} as const;

/**
 * Karşılaştırma için geçici yükleme (Aşama 3). Kalıcı sürümle aynı güvenlik hattından geçer:
 * içerik denetimi → karantina → ClamAV → temizse CLEAN bölgesi → metin/bölüm çıkarma (DocTempChunk).
 * Yalnız yükleyen görür. Saklama süresi DocSetting.tempRetentionHours (varsayılan 24 saat); süresi
 * dolunca dosya (iki bölgeden) ve parçalar silinir, bu dosyayı kullanan karşılaştırmaların değişiklik
 * metinleri de silinir (özet sayılar ve etiketler kalır, `contentPurgedAt`).
 */
@Injectable()
export class TempUploadService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger('DocTempUpload');
    private timer: NodeJS.Timeout | null = null;

    constructor(
        private readonly prisma: PrismaService,
        private readonly jobs: DocJobsService,
        private readonly pipeline: DocumentPipelineService,
        private readonly docs: DocumentsService,
        private readonly settings: DocSettingsService,
        private readonly config: ConfigService,
        @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    ) { }

    onModuleInit() {
        this.jobs.register(JOB_TEMP_SCAN, (job) => this.scan(job));
        this.jobs.register(JOB_TEMP_EXTRACT, (job) => this.extract(job));
        this.jobs.onFinalFailureHook(async (job, message) => {
            const tempId = (job.payload as { tempUploadId?: string })?.tempUploadId;
            if (!tempId) return;
            const detail = message.slice(0, 300);
            if (job.type === JOB_TEMP_SCAN) {
                await this.prisma.$transaction(async (tx) => {
                    const r = await tx.docTempUpload.updateMany({ where: { id: tempId }, data: { scanStatus: 'ERROR', scanDetail: detail } });
                    if (!r.count) return;
                    await tx.auditLog.create({ data: { action: 'DOCUMENT_TEMP_SCAN_ERROR', entityType: 'DocTempUpload', entityId: tempId, actorType: 'SYSTEM', newValue: { detail } } });
                    await this.wakeComparisons(tx, tempId);
                });
            } else if (job.type === JOB_TEMP_EXTRACT) {
                await this.prisma.$transaction(async (tx) => {
                    const r = await tx.docTempUpload.updateMany({ where: { id: tempId }, data: { extractStatus: 'FAILED', extractError: detail } });
                    if (r.count) await this.wakeComparisons(tx, tempId);
                });
            }
        });
        // Süresi dolan geçici dosyaların temizliği: iş kuyruğu çalıştırıcısıyla aynı bayrak.
        const flag = this.config.get<string>('DOC_WORKER_ENABLED');
        const enabled = flag ? flag === 'true' : process.env.NODE_ENV !== 'test';
        if (enabled) {
            const every = Number(this.config.get<string>('DOC_TEMP_CLEANUP_INTERVAL_MS') ?? 10 * 60_000);
            this.timer = setInterval(() => {
                this.cleanupExpired().catch(e => this.logger.error(`Geçici dosya temizliği hatası: ${(e as Error).message}`));
            }, Math.max(30_000, every));
            this.timer.unref?.();
        }
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    private present(t: Prisma.DocTempUploadGetPayload<{ select: typeof tempSelect }>) {
        return {
            ...t,
            classificationLabel: CLASSIFICATION_LABELS[t.classification],
            ready: t.scanStatus === 'CLEAN' && t.extractStatus === 'DONE',
            failed: t.scanStatus === 'INFECTED' || t.scanStatus === 'ERROR' || t.extractStatus === 'FAILED' || t.extractStatus === 'UNSUPPORTED',
        };
    }

    async create(user: RequestUser, file: UploadedDoc | undefined, classification: DocumentClassification = 'INTERNAL') {
        const a = await this.docs.actor(user);
        if (!canUseClassification(a.permissions, classification)) {
            throw new ForbiddenException(`"${CLASSIFICATION_LABELS[classification]}" sınıfı için yetkiniz yok`);
        }
        const info = await this.docs.inspectOrThrow(file);
        const { tempRetentionHours } = await this.settings.get();
        const expiresAt = new Date(Date.now() + tempRetentionHours * 3600_000);
        const key = this.storage.newKey();
        await this.storage.put('QUARANTINE', key, file!.buffer);
        try {
            const t = await this.prisma.$transaction(async (tx) => {
                const row = await tx.docTempUpload.create({
                    data: {
                        createdById: a.userId, fileName: info.safeName, extension: info.extension, mimeType: info.mimeType,
                        sizeBytes: file!.buffer.length, sha256: info.sha256, storageKey: key, classification, expiresAt,
                    },
                    select: tempSelect,
                });
                await this.jobs.enqueue(tx, { type: JOB_TEMP_SCAN, payload: { tempUploadId: row.id }, createdById: a.userId, maxAttempts: 8 });
                await tx.auditLog.create({
                    data: {
                        userId: a.userId, action: 'DOCUMENT_TEMP_UPLOAD', entityType: 'DocTempUpload', entityId: row.id, actorType: 'USER',
                        newValue: { fileName: info.safeName, sha256: info.sha256, sizeBytes: row.sizeBytes, classification, expiresAt: expiresAt.toISOString() },
                    },
                });
                return row;
            });
            return this.present(t);
        } catch (e) {
            await this.storage.delete('QUARANTINE', key).catch(() => undefined);
            throw e;
        }
    }

    async listMine(user: RequestUser) {
        const rows = await this.prisma.docTempUpload.findMany({
            where: { createdById: user.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 50, select: tempSelect,
        });
        return rows.map(r => this.present(r));
    }

    async get(user: RequestUser, id: string) {
        const t = await this.prisma.docTempUpload.findFirst({ where: { id, createdById: user.id, expiresAt: { gt: new Date() } }, select: tempSelect });
        if (!t) throw new NotFoundException('Geçici dosya bulunamadı veya süresi doldu');
        return this.present(t);
    }

    async remove(user: RequestUser, id: string) {
        const t = await this.prisma.docTempUpload.findFirst({ where: { id, createdById: user.id }, select: { id: true } });
        if (!t) throw new NotFoundException('Geçici dosya bulunamadı veya süresi doldu');
        const done = await this.purge(id, { actorType: 'USER', userId: user.id, reason: 'USER_DELETE' });
        return { id, deleted: done };
    }

    /**
     * Süresi dolan geçici dosyaları siler. Çoklu örnekte güvenli: satır silme koşullu, dosya silme idempotent.
     * Önce dosyalar silinir; veritabanı adımı başarısız olursa bir sonraki turda tekrar denenir.
     */
    async cleanupExpired(now = new Date(), batch = 50): Promise<number> {
        const rows = await this.prisma.docTempUpload.findMany({ where: { expiresAt: { lte: now } }, select: { id: true }, orderBy: { expiresAt: 'asc' }, take: batch });
        let n = 0;
        for (const r of rows) {
            try {
                if (await this.purge(r.id, { actorType: 'SYSTEM', reason: 'EXPIRED' })) n++;
            } catch (e) {
                this.logger.error(`Geçici dosya ${r.id} silinemedi: ${(e as Error).message}`);
            }
        }
        if (n) this.logger.log(`Süresi dolan ${n} geçici dosya silindi`);
        return n;
    }

    private async purge(id: string, by: { actorType: 'USER' | 'SYSTEM'; userId?: string; reason: 'EXPIRED' | 'USER_DELETE' }): Promise<boolean> {
        const t = await this.prisma.docTempUpload.findUnique({ where: { id }, select: { id: true, storageKey: true, fileName: true, sha256: true, createdById: true } });
        if (!t) return false;
        await this.storage.delete('QUARANTINE', t.storageKey);
        await this.storage.delete('CLEAN', t.storageKey);
        return this.prisma.$transaction(async (tx) => {
            const comps = await tx.docComparison.findMany({
                where: { OR: [{ sourceTempId: id }, { targetTempId: id }] },
                select: { id: true, status: true },
            });
            const compIds = comps.map(c => c.id);
            let purgedChanges = 0;
            if (compIds.length) {
                purgedChanges = (await tx.docComparisonChange.deleteMany({ where: { comparisonId: { in: compIds } } })).count;
                await tx.docComparison.updateMany({ where: { id: { in: compIds }, contentPurgedAt: null }, data: { contentPurgedAt: new Date() } });
                // AI özeti de içerikten alıntı içerebilir → birlikte silinir (sayılar kalır).
                await tx.docComparisonAiRun.updateMany({ where: { comparisonId: { in: compIds } }, data: { summary: null } });
                await tx.docComparison.updateMany({
                    where: { id: { in: compIds }, status: { in: ['QUEUED', 'RUNNING'] } },
                    data: { status: 'FAILED', error: 'Geçici dosya karşılaştırma tamamlanmadan silindi', finishedAt: new Date() },
                });
            }
            const r = await tx.docTempUpload.deleteMany({ where: { id } });
            if (!r.count) return false;
            await tx.auditLog.create({
                data: {
                    userId: by.userId ?? null, actorType: by.actorType,
                    action: by.reason === 'EXPIRED' ? 'DOCUMENT_TEMP_EXPIRED' : 'DOCUMENT_TEMP_DELETE',
                    entityType: 'DocTempUpload', entityId: id,
                    oldValue: { fileName: t.fileName, sha256: t.sha256, createdById: t.createdById },
                    newValue: { comparisonsPurged: compIds, changesPurged: purgedChanges },
                },
            });
            return true;
        });
    }

    // ---------- iş adımları ----------

    private tempIdOf(job: DocJob): string {
        const id = (job.payload as { tempUploadId?: string })?.tempUploadId;
        if (!id) throw new FinalJobError('İş yükü geçersiz');
        return id;
    }

    /** Bu geçici dosyayı bekleyen karşılaştırma işlerini hemen çalıştırılabilir yapar (geri çekilme beklemesin). */
    private async wakeComparisons(db: Db, tempId: string) {
        const comps = await db.docComparison.findMany({
            where: { status: 'QUEUED', deletedAt: null, OR: [{ sourceTempId: tempId }, { targetTempId: tempId }] },
            select: { id: true },
        });
        if (!comps.length) return;
        const ids = comps.map(c => c.id);
        await db.$executeRaw(Prisma.sql`
            UPDATE "DocJob" SET "runAfter" = NOW(), "updatedAt" = NOW()
            WHERE "type" = ${JOB_COMPARE} AND "status" = 'QUEUED' AND ("payload"->>'comparisonId') IN (${Prisma.join(ids)})`);
    }

    async scan(job: DocJob) {
        const id = this.tempIdOf(job);
        const t = await this.prisma.docTempUpload.findUnique({ where: { id } });
        if (!t) return { skipped: 'DELETED' };
        if (t.scanStatus === 'CLEAN' || t.scanStatus === 'INFECTED') return { skipped: t.scanStatus };
        const data = await this.storage.get('QUARANTINE', t.storageKey);
        const verdict = await this.pipeline.scanBuffer(data);
        if (verdict.status === 'INFECTED') {
            await this.prisma.$transaction(async (tx) => {
                await tx.docTempUpload.update({ where: { id }, data: { scanStatus: 'INFECTED', scanDetail: verdict.signature, scannedAt: new Date() } });
                await tx.auditLog.create({ data: { action: 'DOCUMENT_TEMP_SCAN_INFECTED', entityType: 'DocTempUpload', entityId: id, actorType: 'SYSTEM', newValue: { signature: verdict.signature, sha256: t.sha256 } } });
                await this.wakeComparisons(tx, id);
            });
            this.logger.warn(`Zararlı geçici dosya karantinada: ${id} (${verdict.signature})`);
            return { status: 'INFECTED' };
        }
        await this.storage.move(t.storageKey, 'QUARANTINE', 'CLEAN');
        await this.prisma.$transaction(async (tx) => {
            await tx.docTempUpload.update({ where: { id }, data: { scanStatus: 'CLEAN', storageZone: 'CLEAN', scanDetail: null, scannedAt: new Date() } });
            await tx.auditLog.create({ data: { action: 'DOCUMENT_TEMP_SCAN_CLEAN', entityType: 'DocTempUpload', entityId: id, actorType: 'SYSTEM', newValue: { sha256: t.sha256 } } });
            await this.jobs.enqueue(tx, { type: JOB_TEMP_EXTRACT, payload: { tempUploadId: id }, createdById: job.createdById, maxAttempts: 3 });
        });
        return { status: 'CLEAN' };
    }

    async extract(job: DocJob) {
        const id = this.tempIdOf(job);
        const t = await this.prisma.docTempUpload.findUnique({ where: { id } });
        if (!t) return { skipped: 'DELETED' };
        if (t.scanStatus !== 'CLEAN' || t.storageZone !== 'CLEAN') throw new FinalJobError('Taranmamış dosyadan metin çıkarılmaz');
        if (!SUPPORTED_EXTENSIONS[t.extension]) {
            await this.prisma.$transaction(async (tx) => {
                await tx.docTempUpload.update({ where: { id }, data: { extractStatus: 'UNSUPPORTED', extractError: UNSUPPORTED_MESSAGE } });
                await this.wakeComparisons(tx, id);
            });
            return { status: 'UNSUPPORTED' };
        }
        const data = await this.storage.get('CLEAN', t.storageKey);
        const { chunks, charCount, result } = await this.pipeline.extractChunks(data, t.extension, id);
        const noText = charCount === 0;
        await this.prisma.$transaction(async (tx) => {
            await tx.docTempChunk.deleteMany({ where: { tempUploadId: id } });
            if (chunks.length) await tx.docTempChunk.createMany({ data: chunks.map(c => ({ ...c, tempUploadId: id })) });
            await tx.docTempUpload.update({
                where: { id },
                data: noText
                    ? { extractStatus: 'FAILED', extractError: NO_TEXT_MESSAGE, pageCount: result.pageCount ?? null, charCount: 0 }
                    : { extractStatus: 'DONE', extractError: null, pageCount: result.pageCount ?? null, charCount },
            });
            await this.wakeComparisons(tx, id);
        });
        return { status: noText ? 'EMPTY' : 'DONE', chunks: chunks.length };
    }
}
