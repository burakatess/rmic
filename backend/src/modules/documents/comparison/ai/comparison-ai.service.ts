import { ConflictException, ForbiddenException, HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DocJob, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma';
import { matchesPermission } from '../../../../common/util/permission-match';
import { AiProviderService } from '../../../ai/ai-provider.service';
import { DocJobsService, FinalJobError, RetryableJobError } from '../../jobs/doc-jobs.service';
import { DocumentsService } from '../../documents.service';
import type { RequestUser } from '../../documents.service';
import { DocSettingsService } from '../../doc-settings.service';
import type { DocActor } from '../../document-access';
import { ComparisonService } from '../comparison.service';
import {
    AI_SYSTEM_PROMPT, AiChangeAnnotation, buildAiBatches, buildAiUserPrompt, evaluateAiPolicy, validateAiOutput,
    type AiChangeInput, type AiPolicyResult,
} from './ai-analysis';

export const JOB_COMPARE_AI = 'DOC_COMPARE_AI';

const runSelect = {
    id: true, status: true, model: true, external: true, sentChanges: true, skippedChanges: true, sentChars: true,
    maskedCounts: true, tokensIn: true, tokensOut: true, rejected: true, summary: true, error: true, createdAt: true, finishedAt: true,
    createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

/**
 * Karşılaştırma AI analizi (Aşama 4, HİBRİT mod). Deterministik sonucun üzerine yalnız öneri ekler:
 * değişiklik başına önem/kategori/açıklama + alıntı doğrulaması ve genel özet. Deterministik alanlar,
 * kullanıcı değerlendirmesi ve hiçbir iş kaydı değiştirilmez.
 * Gönderim politikası ve maskeleme `ai-analysis.ts`/`pii-mask.ts`'de; her gönderim sayılarla (içerik
 * olmadan) denetim kaydına yazılır. Model yoksa/hata verirse deterministik sonuç aynen kalır.
 */
@Injectable()
export class ComparisonAiService implements OnModuleInit {
    private readonly logger = new Logger('DocComparisonAi');

    constructor(
        private readonly prisma: PrismaService,
        private readonly jobs: DocJobsService,
        private readonly docs: DocumentsService,
        private readonly settings: DocSettingsService,
        private readonly comparisons: ComparisonService,
        private readonly ai: AiProviderService,
    ) { }

    onModuleInit() {
        this.jobs.register(JOB_COMPARE_AI, (job) => this.run(job));
        this.jobs.onFinalFailureHook(async (job, message) => {
            if (job.type !== JOB_COMPARE_AI) return;
            const runId = (job.payload as { runId?: string })?.runId;
            if (runId) await this.markFailed(runId, message);
        });
    }

    private async policyFor(c: { classification: any; status: string; contentPurgedAt: Date | null }): Promise<AiPolicyResult> {
        const s = await this.settings.get();
        return evaluateAiPolicy({
            classification: c.classification, providerEnabled: this.ai.isEnabled(), providerBaseUrl: this.ai.config.baseUrl,
            externalClassifications: s.aiExternalClassifications, contentPurged: !!c.contentPurgedAt, comparisonDone: c.status === 'DONE',
        });
    }

    private canUseAi(a: DocActor) {
        return matchesPermission(a.permissions, 'document:compare:ai');
    }

    /** Arayüz için: analiz başlatılabilir mi, neden değil, son çalıştırma. */
    async status(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const c = await this.comparisons.loadOwned(a, id);
        const policy = await this.policyFor(c);
        const permitted = this.canUseAi(a);
        const latest = await this.prisma.docComparisonAiRun.findFirst({ where: { comparisonId: id }, orderBy: { createdAt: 'desc' }, select: runSelect });
        return {
            allowed: permitted && policy.allowed,
            reason: !permitted ? 'Yapay zekâ analizi yetkiniz yok (document:compare:ai)' : policy.reason,
            external: policy.external,
            model: this.ai.isEnabled() ? this.ai.config.models.heavy : null,
            latestRun: latest,
        };
    }

    async request(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const c = await this.comparisons.loadOwned(a, id);
        if (!this.canUseAi(a)) throw new ForbiddenException('Yapay zekâ analizi yetkiniz yok');
        const policy = await this.policyFor(c);
        if (!policy.allowed) throw new ForbiddenException(policy.reason ?? 'Yapay zekâ analizi bu karşılaştırma için kullanılamaz');
        const run = await this.prisma.$transaction(async (tx) => {
            const active = await tx.docComparisonAiRun.findFirst({ where: { comparisonId: id, status: { in: ['QUEUED', 'RUNNING'] } }, select: { id: true } });
            if (active) throw new ConflictException('Bu karşılaştırma için analiz zaten sürüyor');
            const r = await tx.docComparisonAiRun.create({ data: { comparisonId: id, createdById: a.userId, external: policy.external } });
            await this.jobs.enqueue(tx, { type: JOB_COMPARE_AI, payload: { runId: r.id }, createdById: a.userId, maxAttempts: 3 });
            await tx.auditLog.create({
                data: {
                    userId: a.userId, action: 'DOCUMENT_COMPARE_AI_REQUEST', entityType: 'DocComparison', entityId: id, actorType: 'USER',
                    newValue: { runId: r.id, classification: c.classification, external: policy.external },
                },
            });
            return r;
        });
        return this.prisma.docComparisonAiRun.findUniqueOrThrow({ where: { id: run.id }, select: runSelect });
    }

    private async markFailed(runId: string, message: string) {
        const error = message.slice(0, 300);
        await this.prisma.$transaction(async (tx) => {
            const r = await tx.docComparisonAiRun.updateMany({ where: { id: runId, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', error, finishedAt: new Date() } });
            if (!r.count) return;
            const run = await tx.docComparisonAiRun.findUniqueOrThrow({ where: { id: runId }, select: { comparisonId: true } });
            await tx.auditLog.create({ data: { action: 'DOCUMENT_COMPARE_AI_FAILED', entityType: 'DocComparison', entityId: run.comparisonId, actorType: 'SYSTEM', newValue: { runId, error } } });
        });
    }

    async run(job: DocJob) {
        const runId = (job.payload as { runId?: string })?.runId;
        if (!runId) throw new FinalJobError('İş yükü geçersiz');
        const run = await this.prisma.docComparisonAiRun.findUnique({ where: { id: runId }, include: { comparison: true } });
        if (!run) return { skipped: 'MISSING' };
        if (run.status === 'DONE' || run.status === 'FAILED') return { skipped: run.status };
        const c = run.comparison;
        if (c.deletedAt) throw new FinalJobError('Karşılaştırma silindi');
        // Politika iş anında yeniden denetlenir (ayar/sağlayıcı değişmiş olabilir).
        const policy = await this.policyFor(c);
        if (!policy.allowed) throw new FinalJobError(policy.reason ?? 'Gönderim politikası izin vermiyor');
        await this.prisma.docComparisonAiRun.updateMany({ where: { id: runId, status: 'QUEUED' }, data: { status: 'RUNNING' } });

        const changes = await this.prisma.docComparisonChange.findMany({
            where: { comparisonId: c.id }, orderBy: { seq: 'asc' },
            select: { id: true, seq: true, kind: true, sourcePath: true, targetPath: true, sourceText: true, targetText: true, signals: true },
        });
        const b = buildAiBatches(changes as AiChangeInput[]);
        const annotations: AiChangeAnnotation[] = [];
        const summaries: string[] = [];
        let rejected = 0;
        let tokensIn = 0;
        let tokensOut = 0;
        let model: string | null = null;
        for (const items of b.batches) {
            let res;
            try {
                res = await this.ai.chat({
                    tier: 'heavy', system: AI_SYSTEM_PROMPT, user: buildAiUserPrompt(items, { sourceLabel: c.sourceLabel, targetLabel: c.targetLabel }),
                    json: true, maxTokens: 4000, temperature: 0.1,
                });
            } catch (e) {
                // Sağlayıcı hata metinleri Türkçe ve iç ayrıntı içermez (ai-provider.service.ts).
                const msg = e instanceof HttpException ? e.message : 'Yapay zekâ servisine ulaşılamadı';
                if (!(e instanceof HttpException)) this.logger.error(`AI çağrısı hatası (${runId}): ${(e as Error).message}`);
                throw new RetryableJobError(msg);
            }
            model = res.model;
            tokensIn += res.tokensIn ?? 0;
            tokensOut += res.tokensOut ?? 0;
            const v = validateAiOutput(res.parsed, items);
            annotations.push(...v.annotations);
            rejected += v.rejected;
            if (v.summary) summaries.push(v.summary);
        }
        if (b.batches.length && !annotations.length && !summaries.length) {
            throw new FinalJobError('Model yanıtı beklenen biçimde değildi; deterministik sonuç geçerli');
        }
        const summary = b.batches.length ? summaries.join(' ').slice(0, 1500) || null : 'Analiz edilecek değişiklik yok (yalnız değişmeyen veya yeri değişen bölümler).';
        const idBySeq = new Map(changes.map(ch => [ch.seq, ch.id]));
        const written = await this.prisma.$transaction(async (tx) => {
            const cur = await tx.docComparison.findUnique({ where: { id: c.id }, select: { contentPurgedAt: true, deletedAt: true } });
            const r = await tx.docComparisonAiRun.findUnique({ where: { id: runId }, select: { status: true } });
            if (!cur || cur.contentPurgedAt || cur.deletedAt || r?.status !== 'RUNNING') return false;
            // Önceki çalıştırmanın yorumları temizlenir; yalnız bu çalıştırmanınki kalır.
            await tx.docComparisonChange.updateMany({
                where: { comparisonId: c.id },
                data: { aiRunId: null, aiSeverity: null, aiCategory: null, aiExplanation: null, aiQuote: null, aiQuoteVerified: null },
            });
            for (const an of annotations) {
                const changeId = idBySeq.get(an.seq);
                if (!changeId) continue;
                await tx.docComparisonChange.update({
                    where: { id: changeId },
                    data: { aiRunId: runId, aiSeverity: an.severity, aiCategory: an.category, aiExplanation: an.explanation, aiQuote: an.quote, aiQuoteVerified: an.quoteVerified },
                });
            }
            const stats = {
                model, external: policy.external, sentChanges: b.sentChanges, skippedChanges: b.skippedChanges, sentChars: b.sentChars,
                maskedCounts: b.masked as Prisma.InputJsonValue, tokensIn: tokensIn || null, tokensOut: tokensOut || null, rejected,
            };
            await tx.docComparisonAiRun.update({ where: { id: runId }, data: { ...stats, status: 'DONE', summary, error: null, finishedAt: new Date() } });
            await tx.docComparison.update({ where: { id: c.id }, data: { mode: 'HYBRID' } });
            await tx.auditLog.create({
                data: {
                    action: 'DOCUMENT_COMPARE_AI_DONE', entityType: 'DocComparison', entityId: c.id, actorType: 'SYSTEM',
                    // İçerik yazılmaz: yalnız ne kadar, nereye, hangi modele gönderildiği.
                    newValue: { runId, ...stats, annotations: annotations.length, classification: c.classification } as Prisma.InputJsonValue,
                },
            });
            return true;
        });
        return { status: written ? 'DONE' : 'DISCARDED', annotations: annotations.length, batches: b.batches.length };
    }
}
