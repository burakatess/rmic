import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Document, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma';
import { matchesPermission } from '../../common/util/permission-match';
import { DocActor, allowedClassifications, documentEditWhere, documentReviewQueueWhere, documentViewWhere } from './document-access';
import { DocumentsService, RequestUser } from './documents.service';

/**
 * Doküman yaşam döngüsü ve yayın onayı (maker-checker).
 *   DRAFT ──submit──▶ IN_REVIEW ──approve──▶ PUBLISHED ──archive──▶ ARCHIVED ──restore──▶ DRAFT
 *                         │  ▲ reject (gerekçe) / withdraw (gönderen)
 *                         ▼  │
 *                        DRAFT
 * Kurallar: gönderilecek sürüm virüs taramasından TEMİZ geçmiş olmalı; gönderen ve güncel sürümü yükleyen
 * onaylayamaz/reddedemez; karar verenin dokümanı görebilmesi (sınıf + kapsam) gerekir. Yeni sürüm
 * yüklemek dokümanı taslağa döndürür (DocumentsService.addVersion). Her geçiş aynı transaction'da loglanır.
 */
type Person = { id: string; name: string };
const person = (u: { id: string; firstName: string | null; lastName: string | null }): Person => ({ id: u.id, name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || '—' });

@Injectable()
export class DocumentLifecycleService {
    constructor(private readonly prisma: PrismaService, private readonly docs: DocumentsService) { }

    private async loadVisible(a: DocActor, id: string) {
        const d = await this.prisma.document.findFirst({ where: { AND: [{ id }, documentViewWhere(a)] }, include: { currentVersion: { select: { id: true, versionNo: true, scanStatus: true, uploadedById: true } } } });
        if (!d) throw new NotFoundException('Doküman bulunamadı');
        return d;
    }

    private async assertEditable(a: DocActor, id: string) {
        const ok = await this.prisma.document.findFirst({ where: { AND: [{ id }, documentEditWhere(a)] }, select: { id: true } });
        if (!ok) throw new ForbiddenException('Bu dokümanı düzenleme yetkiniz yok');
    }

    /** Durum geçişi: yalnız beklenen durumdaysa yazar (yarış durumunda 409). */
    private async transition(a: DocActor, doc: Document, from: Document['status'][], data: Prisma.DocumentUncheckedUpdateInput, action: string, details: Record<string, unknown>) {
        await this.prisma.$transaction(async (tx) => {
            const r = await tx.document.updateMany({ where: { id: doc.id, status: { in: from }, deletedAt: null }, data });
            if (r.count !== 1) throw new ConflictException('Doküman durumu değişmiş; sayfayı yenileyip tekrar deneyin');
            await tx.auditLog.create({
                data: {
                    userId: a.userId, action, entityType: 'Document', entityId: doc.id, actorType: 'USER',
                    oldValue: { status: doc.status }, newValue: { status: data.status ?? doc.status, ...details } as Prisma.InputJsonValue,
                },
            });
        });
    }

    async submit(user: RequestUser, id: string, note?: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        await this.assertEditable(a, id);
        if (d.status !== 'DRAFT') throw new BadRequestException('Yalnız taslak doküman onaya gönderilebilir');
        if (!d.currentVersion || d.currentVersion.scanStatus !== 'CLEAN') throw new BadRequestException('Güncel sürüm virüs taramasından temiz geçmeden onaya gönderilemez');
        const approvers = await this.eligibleApprovers(d, a.userId);
        if (!approvers.length) throw new BadRequestException('Bu dokümanı onaylayabilecek uygun kişi yok (görev ayrılığı ve gizlilik sınıfı nedeniyle). Yöneticinize başvurun.');
        await this.transition(a, d, ['DRAFT'], {
            status: 'IN_REVIEW', submittedById: a.userId, submittedAt: new Date(), submitNote: note?.trim() || null,
            rejectedById: null, rejectedAt: null, rejectionReason: null,
        }, 'DOCUMENT_SUBMIT', { versionNo: d.currentVersion.versionNo, note: note?.trim() || null });
        return this.docs.get(user, id);
    }

    async withdraw(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        if (d.status !== 'IN_REVIEW') throw new BadRequestException('Yalnız incelemedeki doküman geri çekilebilir');
        if (d.submittedById !== a.userId) throw new ForbiddenException('Onay talebini yalnız gönderen geri çekebilir');
        await this.transition(a, d, ['IN_REVIEW'], { status: 'DRAFT', submittedAt: null, submitNote: null }, 'DOCUMENT_WITHDRAW', {});
        return this.docs.get(user, id);
    }

    private async assertDecider(a: DocActor, d: Awaited<ReturnType<DocumentLifecycleService['loadVisible']>>) {
        if (!matchesPermission(a.permissions, 'document:approve')) throw new ForbiddenException('Yayın onayı yetkiniz yok');
        if (d.status !== 'IN_REVIEW') throw new BadRequestException('Doküman incelemede değil');
        if (d.submittedById === a.userId) throw new ForbiddenException('Onaya gönderdiğiniz dokümana karar veremezsiniz (görev ayrılığı)');
        if (d.currentVersion?.uploadedById === a.userId) throw new ForbiddenException('Güncel sürümü yükleyen kişi karar veremez (görev ayrılığı)');
    }

    async approve(user: RequestUser, id: string, note?: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        await this.assertDecider(a, d);
        if (d.currentVersion?.scanStatus !== 'CLEAN') throw new BadRequestException('Güncel sürüm temiz değil; yayımlanamaz');
        const now = new Date();
        await this.transition(a, d, ['IN_REVIEW'], {
            status: 'PUBLISHED', approvedById: a.userId, approvedAt: now, publishedAt: now, publishedVersionNo: d.currentVersion.versionNo,
        }, 'DOCUMENT_PUBLISH', { versionNo: d.currentVersion.versionNo, note: note?.trim() || null, submittedById: d.submittedById });
        return this.docs.get(user, id);
    }

    async reject(user: RequestUser, id: string, reason: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        await this.assertDecider(a, d);
        await this.transition(a, d, ['IN_REVIEW'], {
            status: 'DRAFT', rejectedById: a.userId, rejectedAt: new Date(), rejectionReason: reason.trim(),
        }, 'DOCUMENT_REJECT', { reason: reason.trim(), submittedById: d.submittedById });
        return this.docs.get(user, id);
    }

    async archive(user: RequestUser, id: string, reason: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        if (!matchesPermission(a.permissions, 'document:approve')) throw new ForbiddenException('Arşivleme yetkiniz yok');
        if (d.status !== 'PUBLISHED' && d.status !== 'DRAFT') throw new BadRequestException('Yalnız yayımlanmış veya taslak doküman arşivlenebilir');
        await this.transition(a, d, ['PUBLISHED', 'DRAFT'], { status: 'ARCHIVED', archivedById: a.userId, archivedAt: new Date(), archiveReason: reason.trim() }, 'DOCUMENT_ARCHIVE', { reason: reason.trim() });
        return this.docs.get(user, id);
    }

    async restore(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        if (!matchesPermission(a.permissions, 'document:approve')) throw new ForbiddenException('Arşivden çıkarma yetkiniz yok');
        if (d.status !== 'ARCHIVED') throw new BadRequestException('Doküman arşivde değil');
        await this.transition(a, d, ['ARCHIVED'], { status: 'DRAFT', archivedById: null, archivedAt: null, archiveReason: null }, 'DOCUMENT_RESTORE', {});
        return this.docs.get(user, id);
    }

    /**
     * Uygun onaycılar: aktif, silinmemiş, document:approve izni olan, dokümanın sınıfını ve kaydını görebilen;
     * gönderen ve güncel sürümü yükleyen hariç.
     */
    async eligibleApprovers(d: { id: string; classification: Document['classification']; submittedById?: string | null; currentVersion?: { uploadedById: string } | null }, submitterId?: string): Promise<Person[]> {
        const exclude = new Set([submitterId ?? d.submittedById ?? '', d.currentVersion?.uploadedById ?? ''].filter(Boolean));
        const users = await this.prisma.user.findMany({
            where: { isActive: true, deletedAt: null, id: { notIn: [...exclude] } },
            select: { id: true, firstName: true, lastName: true, role: { select: { permissions: true } }, directorateMemberships: { select: { directorateId: true } } },
            orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        });
        const out: Person[] = [];
        for (const u of users) {
            const perms = Array.isArray(u.role.permissions) ? (u.role.permissions as string[]) : [];
            if (!matchesPermission(perms, 'document:approve') || !allowedClassifications(perms).includes(d.classification)) continue;
            const actor: DocActor = { userId: u.id, permissions: perms, directorateIds: u.directorateMemberships.map(m => m.directorateId) };
            const visible = await this.prisma.document.count({ where: { AND: [{ id: d.id }, documentViewWhere(actor)] } });
            if (visible) out.push(person(u));
        }
        return out;
    }

    async approversFor(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        return this.eligibleApprovers(d, d.status === 'IN_REVIEW' ? d.submittedById ?? undefined : a.userId);
    }

    /** Kararımı bekleyen dokümanlar (Talepler & Onaylar). */
    async reviewQueue(user: RequestUser) {
        const a = await this.docs.actor(user);
        if (!matchesPermission(a.permissions, 'document:approve')) return [];
        return this.prisma.document.findMany({
            where: documentReviewQueueWhere(a), orderBy: { submittedAt: 'asc' },
            select: { id: true, code: true, title: true, classification: true, submittedAt: true, submitNote: true, submittedBy: { select: { id: true, firstName: true, lastName: true } }, currentVersion: { select: { versionNo: true } } },
        });
    }

    // ---------- paylaşım (nesne düzeyi erişim) ----------

    async grantAccess(user: RequestUser, id: string, input: { userId?: string; directorateId?: string; canEdit?: boolean }) {
        const a = await this.docs.actor(user);
        const d = await this.loadVisible(a, id);
        await this.assertEditable(a, id);
        if (!!input.userId === !!input.directorateId) throw new BadRequestException('Kişi veya direktörlükten yalnız biri seçilmeli');
        if (input.userId) {
            const u = await this.prisma.user.findUnique({ where: { id: input.userId }, select: { isActive: true, deletedAt: true } });
            if (!u || !u.isActive || u.deletedAt) throw new BadRequestException('Geçersiz kişi: seçilen kullanıcı bulunamadı veya pasif');
        }
        if (input.directorateId) {
            const dir = await this.prisma.directorate.findUnique({ where: { id: input.directorateId }, select: { id: true } });
            if (!dir) throw new BadRequestException('Geçersiz direktörlük: seçilen direktörlük bulunamadı');
        }
        const dup = await this.prisma.documentAccess.findFirst({ where: { documentId: id, userId: input.userId ?? null, directorateId: input.directorateId ?? null } });
        if (dup) throw new ConflictException('Bu paylaşım zaten var');
        await this.prisma.$transaction(async (tx) => {
            const g = await tx.documentAccess.create({ data: { documentId: id, userId: input.userId ?? null, directorateId: input.directorateId ?? null, canEdit: !!input.canEdit, createdById: a.userId } });
            await tx.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_ACCESS_GRANT', entityType: 'Document', entityId: id, actorType: 'USER', newValue: { accessId: g.id, userId: g.userId, directorateId: g.directorateId, canEdit: g.canEdit, classification: d.classification } } });
        });
        return this.docs.get(user, id);
    }

    async revokeAccess(user: RequestUser, id: string, accessId: string) {
        const a = await this.docs.actor(user);
        await this.loadVisible(a, id);
        await this.assertEditable(a, id);
        const g = await this.prisma.documentAccess.findFirst({ where: { id: accessId, documentId: id } });
        if (!g) throw new NotFoundException('Paylaşım bulunamadı');
        await this.prisma.$transaction(async (tx) => {
            await tx.documentAccess.delete({ where: { id: g.id } });
            await tx.auditLog.create({ data: { userId: a.userId, action: 'DOCUMENT_ACCESS_REVOKE', entityType: 'Document', entityId: id, actorType: 'USER', oldValue: { accessId: g.id, userId: g.userId, directorateId: g.directorateId, canEdit: g.canEdit } } });
        });
        return this.docs.get(user, id);
    }

    // ---------- içerik ve geçmiş ----------

    /** Çıkarılmış bölüm parçaları (yalnız temiz sürüm). */
    async content(user: RequestUser, id: string, versionId: string) {
        const a = await this.docs.actor(user);
        const v = await this.prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id, document: documentViewWhere(a) }, select: { id: true, versionNo: true, scanStatus: true, extractStatus: true, extractError: true } });
        if (!v) throw new NotFoundException('Sürüm bulunamadı');
        if (v.scanStatus !== 'CLEAN') return { ...v, chunks: [] };
        const chunks = await this.prisma.documentChunk.findMany({ where: { versionId }, orderBy: { seq: 'asc' }, select: { seq: true, sectionPath: true, heading: true, page: true, text: true } });
        return { ...v, chunks };
    }

    /** Doküman ve sürümlerine ait denetim kayıtları (zaman çizelgesi). */
    async history(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        const d = await this.prisma.document.findFirst({ where: { AND: [{ id }, documentViewWhere(a)] }, select: { id: true, versions: { select: { id: true, versionNo: true } } } });
        if (!d) throw new NotFoundException('Doküman bulunamadı');
        const vNo = new Map(d.versions.map(v => [v.id, v.versionNo]));
        const logs = await this.prisma.auditLog.findMany({
            where: { OR: [{ entityType: 'Document', entityId: id }, { entityType: 'DocumentVersion', entityId: { in: [...vNo.keys()] } }] },
            orderBy: { createdAt: 'desc' }, take: 200,
            select: { id: true, action: true, entityType: true, entityId: true, actorType: true, createdAt: true, oldValue: true, newValue: true, user: { select: { id: true, firstName: true, lastName: true } } },
        });
        return logs.map(l => ({
            id: l.id, action: l.action, at: l.createdAt, actorType: l.actorType,
            user: l.user ? person(l.user) : null,
            versionNo: l.entityType === 'DocumentVersion' ? vNo.get(l.entityId) ?? null : null,
            details: pickDetails(l.newValue),
            before: pickDetails(l.oldValue),
        }));
    }
}

/** Zaman çizelgesinde gösterilecek alanlar (hash, depolama anahtarı gibi teknik alanlar ayıklanır). */
const SHOW = ['status', 'reason', 'note', 'versionNo', 'fileName', 'title', 'classification', 'signature', 'chunks', 'detail', 'canEdit', 'docType', 'ownerId', 'directorateId', 'effectiveDate', 'reviewDate', 'category', 'tags', 'description', 'code'];
function pickDetails(v: unknown): Record<string, unknown> | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: Record<string, unknown> = {};
    for (const k of SHOW) if (k in (v as Record<string, unknown>)) out[k] = (v as Record<string, unknown>)[k];
    return Object.keys(out).length ? out : null;
}
