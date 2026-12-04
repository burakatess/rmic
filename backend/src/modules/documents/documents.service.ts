import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DocumentClassification, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma';
import { formatRecordId, nextCounterValue } from '../../common/util/sequential-id';
import { matchesPermission } from '../../common/util/permission-match';
import { DocActor, CLASSIFICATION_LABELS, canUseClassification, documentEditWhere, documentViewWhere, allowedClassifications } from './document-access';
import { CreateDocumentDto, ListDocumentsQueryDto, UpdateDocumentDto } from './dto/document.dto';
import { DEFAULT_INSPECT_LIMITS, inspectFile, InspectOk, SUPPORTED_EXTENSIONS } from './security/file-inspector';
import { buildPreview, type DocPreview } from './extraction/doc-preview';
import { STORAGE_PROVIDER } from './storage/storage.provider';
import type { StorageProvider } from './storage/storage.provider';
import { DocJobsService } from './jobs/doc-jobs.service';
import { JOB_SCAN } from './document-pipeline.service';
import { DocSettingsService } from './doc-settings.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface RequestUser { id: string; permissions?: unknown }
export interface UploadedDoc { originalname: string; buffer: Buffer; size: number }

const userName = { select: { id: true, firstName: true, lastName: true } } as const;
const versionSummary = {
    select: {
        id: true, versionNo: true, fileName: true, extension: true, mimeType: true, sizeBytes: true, sha256: true,
        scanStatus: true, scanDetail: true, scannedAt: true, extractStatus: true, extractError: true, pageCount: true,
        charCount: true, changeNote: true, createdAt: true, uploadedBy: userName,
    },
} as const;

const SCAN_LABEL: Record<string, string> = { PENDING: 'Taranıyor (karantinada)', CLEAN: 'Temiz', INFECTED: 'Zararlı — karantinada', ERROR: 'Tarama başarısız' };

@Injectable()
export class DocumentsService {
    private readonly logger = new Logger('Documents');

    constructor(
        private readonly prisma: PrismaService,
        private readonly jobs: DocJobsService,
        private readonly settings: DocSettingsService,
        @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    ) { }

    async actor(user: RequestUser): Promise<DocActor> {
        const permissions = Array.isArray(user.permissions) ? (user.permissions as string[]) : [];
        const ms = await this.prisma.directorateMembership.findMany({ where: { userId: user.id }, select: { directorateId: true } });
        return { userId: user.id, permissions, directorateIds: ms.map(m => m.directorateId) };
    }

    // ---------- okuma ----------

    async list(user: RequestUser, q: ListDocumentsQueryDto) {
        const a = await this.actor(user);
        const page = q.page ?? 1;
        const pageSize = q.pageSize ?? 20;
        const filters: Prisma.DocumentWhereInput[] = [documentViewWhere(a)];
        if (q.status) filters.push({ status: q.status });
        if (q.classification) filters.push({ classification: q.classification });
        if (q.docType) filters.push({ docType: q.docType });
        let ftsIds: string[] | null = null;
        const term = q.q?.trim();
        if (term) {
            ftsIds = await this.fullTextDocumentIds(term);
            filters.push({ OR: [
                { title: { contains: term, mode: 'insensitive' } },
                { code: { contains: term, mode: 'insensitive' } },
                { tags: { has: term } },
                ...(ftsIds.length ? [{ id: { in: ftsIds } }] : []),
            ] });
        }
        const where: Prisma.DocumentWhereInput = { AND: filters };
        const orderBy: Prisma.DocumentOrderByWithRelationInput = q.sort === 'title' ? { title: 'asc' } : q.sort === 'code' ? { code: 'desc' } : q.sort === 'createdAt' ? { createdAt: 'desc' } : { updatedAt: 'desc' };
        const [total, rows] = await Promise.all([
            this.prisma.document.count({ where }),
            this.prisma.document.findMany({
                where, orderBy, skip: (page - 1) * pageSize, take: pageSize,
                include: { owner: userName, directorate: { select: { id: true, name: true } }, currentVersion: versionSummary, _count: { select: { versions: true } } },
            }),
        ]);
        return { total, page, pageSize, data: rows.map(r => this.present(r)), searchedFullText: !!term };
    }

    /** Türkçe tam metin arama — parametreli $queryRaw (CLAUDE.md: $queryRawUnsafe yasak). Erişim filtresi çağıranda uygulanır. */
    private async fullTextDocumentIds(term: string): Promise<string[]> {
        const rows = await this.prisma.$queryRaw<{ documentId: string }[]>(Prisma.sql`
            SELECT DISTINCT v."documentId"
            FROM "DocumentChunk" c
            JOIN "DocumentVersion" v ON v."id" = c."versionId"
            JOIN "Document" d ON d."currentVersionId" = v."id"
            WHERE d."deletedAt" IS NULL
              AND to_tsvector('turkish', c."text") @@ websearch_to_tsquery('turkish', ${term})
            LIMIT 500`);
        return rows.map(r => r.documentId);
    }

    async get(user: RequestUser, id: string) {
        const a = await this.actor(user);
        const doc = await this.prisma.document.findFirst({
            where: { AND: [{ id }, documentViewWhere(a)] },
            include: {
                owner: userName, createdBy: userName, directorate: { select: { id: true, name: true } },
                submittedBy: userName, approvedBy: userName, rejectedBy: userName, archivedBy: userName,
                currentVersion: versionSummary,
                versions: { orderBy: { versionNo: 'desc' }, ...versionSummary },
                access: { select: { id: true, canEdit: true, user: userName, directorate: { select: { id: true, name: true } } } },
            },
        });
        if (!doc) throw new NotFoundException('Doküman bulunamadı');
        const canEdit = matchesPermission(a.permissions, 'document:edit') && !!(await this.prisma.document.findFirst({ where: { AND: [{ id }, documentEditWhere(a)] }, select: { id: true } }));
        const approver = matchesPermission(a.permissions, 'document:approve');
        const uploader = doc.currentVersion?.uploadedBy?.id;
        // Arayüz bayrakları — asıl denetim her uçta backend'de tekrar yapılır.
        const can = {
            edit: canEdit && doc.status !== 'ARCHIVED',
            download: matchesPermission(a.permissions, 'document:download'),
            addVersion: canEdit && matchesPermission(a.permissions, 'document:create') && doc.status !== 'ARCHIVED',
            submit: canEdit && doc.status === 'DRAFT' && doc.currentVersion?.scanStatus === 'CLEAN',
            withdraw: doc.status === 'IN_REVIEW' && doc.submittedById === a.userId,
            decide: approver && doc.status === 'IN_REVIEW' && doc.submittedById !== a.userId && uploader !== a.userId,
            archive: approver && (doc.status === 'PUBLISHED' || doc.status === 'DRAFT'),
            restore: approver && doc.status === 'ARCHIVED',
            delete: canEdit && matchesPermission(a.permissions, 'document:delete') && doc.status !== 'PUBLISHED' && doc.status !== 'IN_REVIEW',
            manageAccess: canEdit,
            rescan: matchesPermission(a.permissions, 'document:settings'),
        };
        return { ...this.present(doc), canEdit, canDownload: can.download, can };
    }

    private present<T extends { classification: DocumentClassification; currentVersion?: any; versions?: any[] }>(d: T) {
        const decorate = (v: any) => v && ({ ...v, scanLabel: SCAN_LABEL[v.scanStatus] ?? v.scanStatus, usable: v.scanStatus === 'CLEAN' });
        return {
            ...d,
            classificationLabel: CLASSIFICATION_LABELS[d.classification],
            currentVersion: decorate(d.currentVersion),
            ...(d.versions ? { versions: d.versions.map(decorate) } : {}),
        };
    }

    // ---------- yazma ----------

    async inspectOrThrow(file: UploadedDoc | undefined): Promise<InspectOk> {
        if (!file?.buffer) throw new BadRequestException('Dosya seçilmedi');
        const { maxFileMb } = await this.settings.get();
        const r = inspectFile(file.buffer, file.originalname, { ...DEFAULT_INSPECT_LIMITS, maxBytes: maxFileMb * 1024 * 1024 });
        if (!r.ok) throw new BadRequestException(r.reason);
        return r;
    }

    private async assertRefs(db: Db, a: DocActor, input: { ownerId?: string | null; directorateId?: string | null; classification?: DocumentClassification }) {
        if (input.classification && !canUseClassification(a.permissions, input.classification)) {
            throw new ForbiddenException(`"${CLASSIFICATION_LABELS[input.classification]}" sınıfı için yetkiniz yok`);
        }
        if (input.ownerId) {
            const o = await db.user.findUnique({ where: { id: input.ownerId }, select: { id: true, isActive: true, deletedAt: true } });
            if (!o || !o.isActive || o.deletedAt) throw new BadRequestException('Geçersiz sahip: seçilen kullanıcı bulunamadı veya pasif');
        }
        if (input.directorateId) {
            const d = await db.directorate.findUnique({ where: { id: input.directorateId }, select: { id: true } });
            if (!d) throw new BadRequestException('Geçersiz direktörlük: seçilen direktörlük bulunamadı');
        }
    }

    /** Aynı içerikten (SHA-256) kullanıcının görebildiği dokümanlar — bilgi amaçlı uyarı. */
    private async visibleDuplicates(a: DocActor, sha: string, excludeDocumentId?: string) {
        const rows = await this.prisma.document.findMany({
            where: { AND: [documentViewWhere(a), { versions: { some: { sha256: sha } } }, ...(excludeDocumentId ? [{ id: { not: excludeDocumentId } }] : [])] },
            select: { id: true, code: true, title: true }, take: 5,
        });
        return rows;
    }

    async create(user: RequestUser, dto: CreateDocumentDto, file: UploadedDoc | undefined) {
        const a = await this.actor(user);
        const info = await this.inspectOrThrow(file);
        const classification = dto.classification ?? 'INTERNAL';
        await this.assertRefs(this.prisma, a, { ownerId: dto.ownerId, directorateId: dto.directorateId, classification });
        const duplicates = await this.visibleDuplicates(a, info.sha256);
        const key = this.storage.newKey();
        await this.storage.put('QUARANTINE', key, file!.buffer);
        try {
            const created = await this.prisma.$transaction(async (tx) => {
                const year = new Date().getFullYear();
                const code = formatRecordId('DOC', await nextCounterValue(tx, `document:${year}`), year);
                const doc = await tx.document.create({
                    data: {
                        code, title: dto.title.trim(), description: dto.description?.trim() || null, docType: dto.docType ?? 'OTHER',
                        category: dto.category?.trim() || null, tags: dto.tags ?? [], classification,
                        ownerId: dto.ownerId ?? a.userId, directorateId: dto.directorateId ?? null,
                        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : null,
                        reviewDate: dto.reviewDate ? new Date(dto.reviewDate) : null,
                        createdById: a.userId,
                    },
                });
                const version = await tx.documentVersion.create({
                    data: {
                        documentId: doc.id, versionNo: 1, fileName: info.safeName, extension: info.extension, mimeType: info.mimeType,
                        sizeBytes: file!.buffer.length, sha256: info.sha256, storageKey: key, changeNote: dto.changeNote?.trim() || null, uploadedById: a.userId,
                    },
                });
                await tx.document.update({ where: { id: doc.id }, data: { currentVersionId: version.id } });
                await this.jobs.enqueue(tx, { type: JOB_SCAN, payload: { versionId: version.id }, createdById: a.userId, maxAttempts: 8 });
                await tx.auditLog.create({
                    data: {
                        userId: a.userId, action: 'DOCUMENT_CREATE', entityType: 'Document', entityId: doc.id, actorType: 'USER',
                        newValue: { code, title: doc.title, classification, docType: doc.docType, ownerId: doc.ownerId, directorateId: doc.directorateId, versionId: version.id, fileName: info.safeName, sha256: info.sha256, sizeBytes: version.sizeBytes },
                    },
                });
                return doc;
            });
            return { ...(await this.get(user, created.id)), duplicates };
        } catch (e) {
            await this.storage.delete('QUARANTINE', key).catch(() => undefined);
            throw e;
        }
    }

    private async loadEditable(a: DocActor, id: string) {
        const doc = await this.prisma.document.findFirst({ where: { AND: [{ id }, documentViewWhere(a)] }, include: { currentVersion: { select: { sha256: true } } } });
        if (!doc) throw new NotFoundException('Doküman bulunamadı');
        const editable = await this.prisma.document.findFirst({ where: { AND: [{ id }, documentEditWhere(a)] }, select: { id: true } });
        if (!editable) throw new ForbiddenException('Bu dokümanı düzenleme yetkiniz yok');
        return doc;
    }

    async addVersion(user: RequestUser, id: string, changeNote: string | undefined, file: UploadedDoc | undefined) {
        const a = await this.actor(user);
        const doc = await this.loadEditable(a, id);
        if (doc.status === 'ARCHIVED') throw new BadRequestException('Arşivlenmiş dokümana yeni sürüm eklenemez');
        const info = await this.inspectOrThrow(file);
        if (doc.currentVersion?.sha256 === info.sha256) throw new ConflictException('Yüklenen dosya mevcut sürümle aynı (SHA-256 eşleşti)');
        const key = this.storage.newKey();
        await this.storage.put('QUARANTINE', key, file!.buffer);
        try {
            await this.prisma.$transaction(async (tx) => {
                const last = await tx.documentVersion.aggregate({ where: { documentId: id }, _max: { versionNo: true } });
                const versionNo = (last._max.versionNo ?? 0) + 1;
                const version = await tx.documentVersion.create({
                    data: {
                        documentId: id, versionNo, fileName: info.safeName, extension: info.extension, mimeType: info.mimeType,
                        sizeBytes: file!.buffer.length, sha256: info.sha256, storageKey: key, changeNote: changeNote?.trim() || null, uploadedById: a.userId,
                    },
                });
                // Yeni sürüm yayın onayından geçmelidir: yayımlanmış/onaylı doküman taslağa döner (Aşama 2 yaşam döngüsü).
                const status = doc.status === 'PUBLISHED' || doc.status === 'APPROVED' || doc.status === 'IN_REVIEW' ? 'DRAFT' : doc.status;
                // İncelemedeki talep yeni içerikle geçersizleşir; yayın bilgisi (publishedAt/VersionNo) geçmiş olarak kalır.
                await tx.document.update({ where: { id }, data: { currentVersionId: version.id, status, ...(doc.status === 'IN_REVIEW' ? { submittedAt: null, submitNote: null } : {}) } });
                await this.jobs.enqueue(tx, { type: JOB_SCAN, payload: { versionId: version.id }, createdById: a.userId, maxAttempts: 8 });
                await tx.auditLog.create({
                    data: {
                        userId: a.userId, action: 'DOCUMENT_VERSION_ADD', entityType: 'Document', entityId: id, actorType: 'USER',
                        oldValue: { status: doc.status, currentVersionId: doc.currentVersionId },
                        newValue: { status, versionId: version.id, versionNo, fileName: info.safeName, sha256: info.sha256, sizeBytes: version.sizeBytes },
                    },
                });
            });
        } catch (e) {
            await this.storage.delete('QUARANTINE', key).catch(() => undefined);
            throw e;
        }
        return this.get(user, id);
    }

    async update(user: RequestUser, id: string, dto: UpdateDocumentDto) {
        const a = await this.actor(user);
        const doc = await this.loadEditable(a, id);
        await this.assertRefs(this.prisma, a, { ownerId: dto.ownerId, directorateId: dto.directorateId ?? undefined, classification: dto.classification });
        const data: Prisma.DocumentUncheckedUpdateInput = {};
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const set = (k: keyof Prisma.DocumentUncheckedUpdateInput, v: unknown, old: unknown) => {
            const norm = (x: unknown) => (x instanceof Date ? x.toISOString() : Array.isArray(x) ? JSON.stringify(x) : x ?? null);
            if (norm(v) === norm(old)) return;
            (data as any)[k] = v; before[k as string] = old ?? null; after[k as string] = v ?? null;
        };
        if (dto.title !== undefined) set('title', dto.title.trim(), doc.title);
        if (dto.description !== undefined) set('description', dto.description?.trim() || null, doc.description);
        if (dto.docType !== undefined) set('docType', dto.docType, doc.docType);
        if (dto.category !== undefined) set('category', dto.category?.trim() || null, doc.category);
        if (dto.tags !== undefined) set('tags', dto.tags, doc.tags);
        if (dto.classification !== undefined) set('classification', dto.classification, doc.classification);
        if (dto.ownerId !== undefined) set('ownerId', dto.ownerId, doc.ownerId);
        if (dto.directorateId !== undefined) set('directorateId', dto.directorateId, doc.directorateId);
        if (dto.effectiveDate !== undefined) set('effectiveDate', dto.effectiveDate ? new Date(dto.effectiveDate) : null, doc.effectiveDate);
        if (dto.reviewDate !== undefined) set('reviewDate', dto.reviewDate ? new Date(dto.reviewDate) : null, doc.reviewDate);
        if (!Object.keys(data).length) return this.get(user, id);
        await this.prisma.$transaction(async (tx) => {
            await tx.document.update({ where: { id }, data });
            await tx.auditLog.create({
                data: {
                    userId: a.userId, entityType: 'Document', entityId: id, actorType: 'USER',
                    // Sınıf değişikliği erişimi etkiler → SIEM için ayrı, kararlı eylem adı.
                    action: 'classification' in data ? 'DOCUMENT_CLASSIFICATION_CHANGE' : 'DOCUMENT_UPDATE',
                    oldValue: before as Prisma.InputJsonValue, newValue: after as Prisma.InputJsonValue,
                },
            });
        });
        return this.get(user, id);
    }

    async remove(user: RequestUser, id: string, reason: string) {
        const a = await this.actor(user);
        const doc = await this.loadEditable(a, id);
        if (doc.status === 'PUBLISHED') throw new BadRequestException('Yayımlanmış doküman silinemez; önce arşivleyin');
        if (doc.status === 'IN_REVIEW') throw new BadRequestException('Onaydaki doküman silinemez; önce onay talebini geri çekin');
        await this.prisma.$transaction(async (tx) => {
            // Durum koşullu: eşzamanlı onaya gönderme ile yarışta onaydaki doküman silinmez.
            const r = await tx.document.updateMany({ where: { id, deletedAt: null, status: { notIn: ['PUBLISHED', 'IN_REVIEW'] } }, data: { deletedAt: new Date() } });
            if (r.count !== 1) throw new ConflictException('Doküman durumu değişmiş; sayfayı yenileyip tekrar deneyin');
            await tx.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_DELETE', entityType: 'Document', entityId: id, actorType: 'USER', oldValue: { code: doc.code, title: doc.title, status: doc.status }, newValue: { reason: reason.trim() } } });
        });
        return { id, deleted: true };
    }

    async rescan(user: RequestUser, id: string, versionId: string) {
        const a = await this.actor(user);
        const v = await this.prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id, document: documentViewWhere(a) } });
        if (!v) throw new NotFoundException('Sürüm bulunamadı');
        if (v.scanStatus !== 'ERROR') throw new BadRequestException('Yalnız taraması başarısız olan sürüm yeniden taranabilir');
        await this.prisma.$transaction(async (tx) => {
            await tx.documentVersion.update({ where: { id: v.id }, data: { scanStatus: 'PENDING', scanDetail: null } });
            await this.jobs.enqueue(tx, { type: JOB_SCAN, payload: { versionId: v.id }, createdById: a.userId, maxAttempts: 8 });
            await tx.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_RESCAN', entityType: 'DocumentVersion', entityId: v.id, actorType: 'USER', newValue: { documentId: id } } });
        });
        return { id: v.id, scanStatus: 'PENDING' };
    }

    /** İndirme: yalnız temiz bölgedeki dosya. Her indirme salt olay olarak loglanır (iş verisi değiştirmez). */
    async download(user: RequestUser, id: string, versionId: string, meta: { ip?: string; userAgent?: string }) {
        const a = await this.actor(user);
        const v = await this.cleanVersion(a, id, versionId, 'indirilemez');
        const data = await this.storage.get('CLEAN', v.storageKey);
        await this.prisma.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_DOWNLOAD', entityType: 'DocumentVersion', entityId: v.id, actorType: 'USER', ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null, newValue: { documentId: id, versionNo: v.versionNo, sha256: v.sha256 } } });
        return { data, fileName: v.fileName, mimeType: v.mimeType };
    }

    private async cleanVersion(a: DocActor, id: string, versionId: string, verb: string) {
        const v = await this.prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id, document: documentViewWhere(a) } });
        if (!v) throw new NotFoundException('Sürüm bulunamadı');
        if (v.scanStatus !== 'CLEAN' || v.storageZone !== 'CLEAN') {
            throw new ConflictException(v.scanStatus === 'INFECTED' ? `Dosya zararlı içerik nedeniyle karantinada; ${verb}` : `Dosya henüz virüs taramasından geçmedi; ${verb}`);
        }
        return v;
    }

    /**
     * Uygulama içi görünüm (biçimli). Word/Excel/PowerPoint/metin yapısal JSON olarak döner;
     * içerik metin görünümüyle aynı olduğundan `document:view` yeter. PDF'in kendisi (bayt) ayrı uçtan,
     * indirme izniyle gelir — burada yalnız `canOpenOriginal` bildirilir. Her içerik gösterimi loglanır.
     */
    async preview(user: RequestUser, id: string, versionId: string, meta: { ip?: string; userAgent?: string }) {
        const a = await this.actor(user);
        const v = await this.cleanVersion(a, id, versionId, 'görüntülenemez');
        const spec = SUPPORTED_EXTENSIONS[v.extension];
        if (!spec) throw new BadRequestException('Bu dosya türü uygulama içinde görüntülenemez');
        const canOpenOriginal = matchesPermission(a.permissions, 'document:download');
        let preview: DocPreview;
        if (spec.kind === 'pdf') {
            preview = { kind: 'pdf', pageCount: v.pageCount };
        } else {
            const data = await this.storage.get('CLEAN', v.storageKey);
            try {
                preview = await buildPreview(data, spec.kind);
            } catch (e) {
                this.logger.warn(`Görünüm üretilemedi (${v.id}): ${(e as Error).message}`);
                throw new UnprocessableEntityException('Dosya uygulama içinde görüntülenemedi; metin görünümünü kullanabilir veya dosyayı indirebilirsiniz');
            }
            await this.prisma.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_PREVIEW', entityType: 'DocumentVersion', entityId: v.id, actorType: 'USER', ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null, newValue: { documentId: id, versionNo: v.versionNo, format: spec.kind } } });
        }
        return { versionId: v.id, versionNo: v.versionNo, fileName: v.fileName, canOpenOriginal, preview };
    }

    /** PDF'in tarayıcı görüntüleyicisinde açılması (yalnız PDF; indirme izni; DOCUMENT_PREVIEW loglanır). */
    async previewFile(user: RequestUser, id: string, versionId: string, meta: { ip?: string; userAgent?: string }) {
        const a = await this.actor(user);
        const v = await this.cleanVersion(a, id, versionId, 'görüntülenemez');
        if (SUPPORTED_EXTENSIONS[v.extension]?.kind !== 'pdf') throw new BadRequestException('Tarayıcı görüntüleyicisi yalnız PDF için kullanılır');
        const data = await this.storage.get('CLEAN', v.storageKey);
        await this.prisma.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_PREVIEW', entityType: 'DocumentVersion', entityId: v.id, actorType: 'USER', ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null, newValue: { documentId: id, versionNo: v.versionNo, format: 'pdf' } } });
        return { data, fileName: v.fileName };
    }

    async meta(user: RequestUser) {
        const a = await this.actor(user);
        const s = await this.settings.get();
        return {
            classifications: allowedClassifications(a.permissions).map(c => ({ value: c, label: CLASSIFICATION_LABELS[c] })),
            maxFileMb: s.maxFileMb,
            storageDriver: this.storage.driver,
        };
    }
}
