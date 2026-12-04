import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { DocChangeReview, DocJob, DocumentClassification, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import { formatRecordId, nextCounterValue } from '../../../common/util/sequential-id';
import { DocJobsService, FinalJobError, RetryableJobError } from '../jobs/doc-jobs.service';
import { DocumentsService } from '../documents.service';
import type { RequestUser } from '../documents.service';
import { CLASSIFICATION_LABELS, DocActor, allowedClassifications, documentViewWhere } from '../document-access';
import { CompareLimitError, compareSections, sectionsFromChunks, type ChunkInput, type SectionChange } from './diff-engine';
import { JOB_COMPARE } from './temp-upload.service';
import type { CompareSideDto, CreateComparisonDto, ListComparisonsQueryDto, ReviewChangeDto } from './comparison.dto';

const CLASS_RANK: Record<DocumentClassification, number> = { PUBLIC: 0, INTERNAL: 1, CONFIDENTIAL: 2, SECRET: 3 };
const maxClass = (a: DocumentClassification, b: DocumentClassification) => (CLASS_RANK[a] >= CLASS_RANK[b] ? a : b);

const STATUS_LABEL: Record<string, string> = { QUEUED: 'Sırada', RUNNING: 'Çalışıyor', DONE: 'Tamamlandı', FAILED: 'Başarısız' };

const userName = { select: { id: true, firstName: true, lastName: true } } as const;
const sideVersion = { select: { id: true, versionNo: true, documentId: true, document: { select: { id: true, code: true, title: true } } } } as const;
const sideTemp = { select: { id: true, fileName: true, expiresAt: true } } as const;
const listSelect = {
    id: true, code: true, mode: true, status: true, error: true, sourceLabel: true, targetLabel: true, classification: true,
    summary: true, contentPurgedAt: true, createdAt: true, finishedAt: true,
    sourceVersionId: true, targetVersionId: true, sourceTempId: true, targetTempId: true,
    sourceVersion: sideVersion, targetVersion: sideVersion, sourceTemp: sideTemp, targetTemp: sideTemp,
} as const;

interface ResolvedSide {
    versionId: string | null;
    tempId: string | null;
    label: string;
    classification: DocumentClassification;
}

/**
 * Deterministik doküman karşılaştırma (Aşama 3). Yapay zekâ kullanılmaz: bölüm ağacı eşleme + kelime
 * farkı + kural tabanlı işaretler (diff-engine.ts). Taraflar kalıcı sürüm (görünür, temiz, metni
 * çıkarılmış) veya kullanıcının kendi geçici yüklemesi olabilir.
 * Görünürlük: karşılaştırmayı yalnız oluşturan görür; okuma anında sürüm tarafları için doküman
 * erişimi ve sınıf tavanı yeniden denetlenir (erişimi kalkan kullanıcı sonucu göremez).
 */
@Injectable()
export class ComparisonService implements OnModuleInit {
    private readonly logger = new Logger('DocComparison');

    constructor(
        private readonly prisma: PrismaService,
        private readonly jobs: DocJobsService,
        private readonly docs: DocumentsService,
    ) { }

    onModuleInit() {
        this.jobs.register(JOB_COMPARE, (job) => this.run(job));
        this.jobs.onFinalFailureHook(async (job, message) => {
            if (job.type !== JOB_COMPARE) return;
            const id = (job.payload as { comparisonId?: string })?.comparisonId;
            if (!id) return;
            await this.markFailed(id, message);
        });
    }

    private async markFailed(id: string, message: string) {
        const error = message.slice(0, 300);
        await this.prisma.$transaction(async (tx) => {
            const r = await tx.docComparison.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', error, finishedAt: new Date() } });
            if (!r.count) return;
            await tx.auditLog.create({ data: { action: 'DOCUMENT_COMPARE_FAILED', entityType: 'DocComparison', entityId: id, actorType: 'SYSTEM', newValue: { error } } });
        });
    }

    // ---------- oluşturma ----------

    private async resolveSide(a: DocActor, side: CompareSideDto, which: 'Kaynak' | 'Hedef'): Promise<ResolvedSide> {
        const hasV = !!side?.versionId;
        const hasT = !!side?.tempUploadId;
        if (hasV === hasT) throw new BadRequestException(`${which}: bir doküman sürümü veya bir geçici dosya seçin`);
        if (hasV) {
            const v = await this.prisma.documentVersion.findFirst({
                where: { id: side.versionId, document: documentViewWhere(a) },
                select: { id: true, versionNo: true, scanStatus: true, extractStatus: true, extractError: true, document: { select: { code: true, title: true, classification: true } } },
            });
            if (!v) throw new BadRequestException(`Geçersiz ${which.toLowerCase()}: seçilen sürüm bulunamadı`);
            if (v.scanStatus !== 'CLEAN') throw new BadRequestException(`${which}: sürüm virüs taramasından geçmedi; karşılaştırılamaz`);
            if (v.extractStatus !== 'DONE') {
                throw new BadRequestException(v.extractStatus === 'PENDING'
                    ? `${which}: sürümün metni henüz çıkarılmadı; biraz sonra tekrar deneyin`
                    : `${which}: sürümden metin çıkarılamadı${v.extractError ? ` (${v.extractError})` : ''}`);
            }
            return { versionId: v.id, tempId: null, label: `${v.document.code} v${v.versionNo} — ${v.document.title}`.slice(0, 400), classification: v.document.classification };
        }
        const t = await this.prisma.docTempUpload.findFirst({
            where: { id: side.tempUploadId, createdById: a.userId, expiresAt: { gt: new Date() } },
            select: { id: true, fileName: true, classification: true, scanStatus: true, extractStatus: true, extractError: true, scanDetail: true },
        });
        if (!t) throw new BadRequestException(`Geçersiz ${which.toLowerCase()}: geçici dosya bulunamadı veya süresi doldu`);
        if (t.scanStatus === 'INFECTED') throw new BadRequestException(`${which}: dosya zararlı içerik nedeniyle karantinada`);
        if (t.scanStatus === 'ERROR') throw new BadRequestException(`${which}: dosya virüs taramasından geçemedi`);
        if (t.extractStatus === 'FAILED' || t.extractStatus === 'UNSUPPORTED') {
            throw new BadRequestException(`${which}: dosyadan metin çıkarılamadı${t.extractError ? ` (${t.extractError})` : ''}`);
        }
        return { versionId: null, tempId: t.id, label: `Geçici dosya: ${t.fileName}`.slice(0, 400), classification: t.classification };
    }

    async create(user: RequestUser, dto: CreateComparisonDto) {
        const a = await this.docs.actor(user);
        const src = await this.resolveSide(a, dto.source, 'Kaynak');
        const tgt = await this.resolveSide(a, dto.target, 'Hedef');
        if ((src.versionId && src.versionId === tgt.versionId) || (src.tempId && src.tempId === tgt.tempId)) {
            throw new BadRequestException('Kaynak ve hedef aynı olamaz');
        }
        const classification = maxClass(src.classification, tgt.classification);
        const created = await this.prisma.$transaction(async (tx) => {
            const year = new Date().getFullYear();
            const code = formatRecordId('CMP', await nextCounterValue(tx, `doc-comparison:${year}`), year);
            const c = await tx.docComparison.create({
                data: {
                    code, createdById: a.userId, classification,
                    sourceVersionId: src.versionId, sourceTempId: src.tempId, sourceLabel: src.label,
                    targetVersionId: tgt.versionId, targetTempId: tgt.tempId, targetLabel: tgt.label,
                },
            });
            await this.jobs.enqueue(tx, { type: JOB_COMPARE, payload: { comparisonId: c.id }, createdById: a.userId, maxAttempts: 12 });
            await tx.auditLog.create({
                data: {
                    userId: a.userId, action: 'DOCUMENT_COMPARE_CREATE', entityType: 'DocComparison', entityId: c.id, actorType: 'USER',
                    newValue: { code, classification, source: { versionId: src.versionId, tempUploadId: src.tempId }, target: { versionId: tgt.versionId, tempUploadId: tgt.tempId } },
                },
            });
            return c;
        });
        return this.get(user, created.id);
    }

    // ---------- iş ----------

    private async loadChunks(side: { versionId: string | null; tempId: string | null; label: string }, which: string, purged: boolean): Promise<ChunkInput[]> {
        if (side.versionId) {
            const v = await this.prisma.documentVersion.findUnique({ where: { id: side.versionId }, select: { scanStatus: true, extractStatus: true } });
            if (!v) throw new FinalJobError(`${which} sürüm artık mevcut değil`);
            if (v.scanStatus !== 'CLEAN' || v.extractStatus !== 'DONE') throw new FinalJobError(`${which} sürümün metni kullanılamıyor`);
            return this.prisma.documentChunk.findMany({ where: { versionId: side.versionId }, orderBy: { seq: 'asc' }, select: { seq: true, sectionPath: true, heading: true, text: true } });
        }
        if (!side.tempId || purged) throw new FinalJobError(`${which} geçici dosyanın süresi doldu veya silindi`);
        const t = await this.prisma.docTempUpload.findUnique({ where: { id: side.tempId }, select: { scanStatus: true, extractStatus: true, extractError: true } });
        if (!t) throw new FinalJobError(`${which} geçici dosyanın süresi doldu veya silindi`);
        if (t.scanStatus === 'INFECTED') throw new FinalJobError(`${which} dosya zararlı içerik nedeniyle karantinada`);
        if (t.scanStatus === 'ERROR') throw new FinalJobError(`${which} dosya virüs taramasından geçemedi`);
        if (t.extractStatus === 'FAILED' || t.extractStatus === 'UNSUPPORTED') throw new FinalJobError(`${which} dosyadan metin çıkarılamadı${t.extractError ? ` (${t.extractError})` : ''}`);
        if (t.scanStatus !== 'CLEAN' || t.extractStatus !== 'DONE') throw new RetryableJobError(`${which} dosya henüz taranıyor / metni çıkarılıyor`);
        return this.prisma.docTempChunk.findMany({ where: { tempUploadId: side.tempId }, orderBy: { seq: 'asc' }, select: { seq: true, sectionPath: true, heading: true, text: true } });
    }

    async run(job: DocJob) {
        const id = (job.payload as { comparisonId?: string })?.comparisonId;
        if (!id) throw new FinalJobError('İş yükü geçersiz');
        const c = await this.prisma.docComparison.findUnique({ where: { id } });
        if (!c) return { skipped: 'MISSING' };
        if (c.deletedAt) {
            await this.prisma.docComparison.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', error: 'Karşılaştırma silindi', finishedAt: new Date() } });
            return { skipped: 'DELETED' };
        }
        if (c.status === 'DONE' || c.status === 'FAILED') return { skipped: c.status };
        const purged = !!c.contentPurgedAt;
        const srcChunks = await this.loadChunks({ versionId: c.sourceVersionId, tempId: c.sourceTempId, label: c.sourceLabel }, 'Kaynak:', purged);
        const tgtChunks = await this.loadChunks({ versionId: c.targetVersionId, tempId: c.targetTempId, label: c.targetLabel }, 'Hedef:', purged);
        await this.prisma.docComparison.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'RUNNING' } });
        let result;
        try {
            result = compareSections(sectionsFromChunks(srcChunks), sectionsFromChunks(tgtChunks));
        } catch (e) {
            if (e instanceof CompareLimitError) throw new FinalJobError(e.message);
            throw e;
        }
        const rows = result.changes.map((ch, seq) => this.toRow(id, seq, ch));
        const written = await this.prisma.$transaction(async (tx) => {
            // Bu arada geçici dosya silindiyse / karşılaştırma silindiyse içerik yazılmaz.
            const cur = await tx.docComparison.findUnique({ where: { id }, select: { status: true, contentPurgedAt: true, deletedAt: true } });
            if (!cur || cur.contentPurgedAt || cur.deletedAt || cur.status !== 'RUNNING') return false;
            await tx.docComparisonChange.deleteMany({ where: { comparisonId: id } });
            for (let i = 0; i < rows.length; i += 500) await tx.docComparisonChange.createMany({ data: rows.slice(i, i + 500) });
            await tx.docComparison.update({
                where: { id },
                data: { status: 'DONE', error: null, summary: result.summary as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
            });
            await tx.auditLog.create({
                data: {
                    action: 'DOCUMENT_COMPARE_DONE', entityType: 'DocComparison', entityId: id, actorType: 'SYSTEM',
                    newValue: { ...result.summary, changes: rows.length } as unknown as Prisma.InputJsonValue,
                },
            });
            return true;
        });
        return { status: written ? 'DONE' : 'DISCARDED', changes: rows.length };
    }

    private toRow(comparisonId: string, seq: number, ch: SectionChange): Prisma.DocComparisonChangeCreateManyInput {
        const keepSource = ch.kind === 'REMOVED' || ch.kind === 'MODIFIED';
        const keepTarget = ch.kind !== 'REMOVED';
        return {
            comparisonId, seq, kind: ch.kind,
            sourcePath: ch.source?.path ?? null, sourceHeading: ch.source?.heading ?? null,
            sourceText: keepSource ? ch.source?.text ?? null : null,
            targetPath: ch.target?.path ?? null, targetHeading: ch.target?.heading ?? null,
            targetText: keepTarget ? ch.target?.text ?? null : null,
            similarity: ch.similarity ?? null,
            ops: ch.ops ? (ch.ops as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
            signals: ch.signals,
            signalDetail: ch.detail ? (ch.detail as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        };
    }

    // ---------- okuma ----------

    /** Sahiplik + sınıf tavanı + sürüm tarafları için güncel doküman erişimi. */
    async loadOwned(a: DocActor, id: string) {
        const c = await this.prisma.docComparison.findFirst({ where: { id, createdById: a.userId, deletedAt: null }, select: listSelect });
        if (!c) throw new NotFoundException('Karşılaştırma bulunamadı');
        if (!allowedClassifications(a.permissions).includes(c.classification)) {
            throw new ForbiddenException(`"${CLASSIFICATION_LABELS[c.classification]}" sınıfındaki karşılaştırmayı görme yetkiniz yok`);
        }
        const versionIds = [c.sourceVersionId, c.targetVersionId].filter((v): v is string => !!v);
        if (versionIds.length) {
            const visible = await this.prisma.documentVersion.count({ where: { id: { in: versionIds }, document: documentViewWhere(a) } });
            if (visible !== versionIds.length) throw new ForbiddenException('Karşılaştırılan dokümanlardan birine artık erişiminiz yok');
        }
        return c;
    }

    private presentHeader(c: Prisma.DocComparisonGetPayload<{ select: typeof listSelect }>) {
        return {
            ...c,
            statusLabel: STATUS_LABEL[c.status] ?? c.status,
            classificationLabel: CLASSIFICATION_LABELS[c.classification],
        };
    }

    async list(user: RequestUser, q: ListComparisonsQueryDto) {
        const a = await this.docs.actor(user);
        const page = q.page ?? 1;
        const pageSize = q.pageSize ?? 20;
        const where: Prisma.DocComparisonWhereInput = { createdById: a.userId, deletedAt: null, classification: { in: allowedClassifications(a.permissions) } };
        const [total, rows] = await Promise.all([
            this.prisma.docComparison.count({ where }),
            this.prisma.docComparison.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: listSelect }),
        ]);
        return { total, page, pageSize, data: rows.map(r => this.presentHeader(r)) };
    }

    async get(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const c = await this.loadOwned(a, id);
        const changes = c.status === 'DONE'
            ? await this.prisma.docComparisonChange.findMany({
                where: { comparisonId: id }, orderBy: { seq: 'asc' },
                select: {
                    id: true, seq: true, kind: true, sourcePath: true, sourceHeading: true, sourceText: true, targetPath: true, targetHeading: true, targetText: true,
                    similarity: true, ops: true, signals: true, signalDetail: true, review: true, reviewNote: true, reviewedAt: true, reviewedBy: userName,
                    aiSeverity: true, aiCategory: true, aiExplanation: true, aiQuote: true, aiQuoteVerified: true,
                },
            })
            : [];
        return { ...this.presentHeader(c), changes };
    }

    async review(user: RequestUser, id: string, changeId: string, dto: ReviewChangeDto) {
        const a = await this.docs.actor(user);
        const c = await this.loadOwned(a, id);
        if (c.status !== 'DONE') throw new BadRequestException('Karşılaştırma tamamlanmadan değişiklik değerlendirilemez');
        const ch = await this.prisma.docComparisonChange.findFirst({ where: { id: changeId, comparisonId: id }, select: { id: true, kind: true, review: true, reviewNote: true, seq: true } });
        if (!ch) throw new NotFoundException('Değişiklik bulunamadı');
        if (ch.kind === 'UNCHANGED') throw new BadRequestException('Değişmeyen bölüm değerlendirilemez');
        const review = dto.review as DocChangeReview;
        const note = dto.note?.trim() || null;
        const updated = await this.prisma.$transaction(async (tx) => {
            const u = await tx.docComparisonChange.update({
                where: { id: ch.id },
                data: review === 'OPEN' ? { review, reviewNote: null, reviewedById: null, reviewedAt: null } : { review, reviewNote: note, reviewedById: a.userId, reviewedAt: new Date() },
                select: { id: true, review: true, reviewNote: true, reviewedAt: true, reviewedBy: userName },
            });
            await tx.auditLog.create({
                data: {
                    userId: a.userId, action: 'DOCUMENT_COMPARE_CHANGE_REVIEW', entityType: 'DocComparison', entityId: id, actorType: 'USER',
                    oldValue: { changeId: ch.id, seq: ch.seq, review: ch.review, note: ch.reviewNote },
                    newValue: { changeId: ch.id, seq: ch.seq, review: u.review, note: u.reviewNote },
                },
            });
            return u;
        });
        return updated;
    }

    async remove(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const c = await this.prisma.docComparison.findFirst({ where: { id, createdById: a.userId, deletedAt: null }, select: { id: true, code: true, status: true } });
        if (!c) throw new NotFoundException('Karşılaştırma bulunamadı');
        await this.prisma.$transaction(async (tx) => {
            const r = await tx.docComparison.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
            if (!r.count) throw new NotFoundException('Karşılaştırma bulunamadı');
            await tx.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_COMPARE_DELETE', entityType: 'DocComparison', entityId: id, actorType: 'USER', oldValue: { code: c.code, status: c.status } } });
        });
        return { id, deleted: true };
    }
}
