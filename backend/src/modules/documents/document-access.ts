import { DocumentClassification, Prisma } from '@prisma/client';
import { matchesPermission } from '../../common/util/permission-match';

/**
 * Doküman erişim kuralları (saf fonksiyonlar — liste, arama, detay, indirme, karşılaştırma
 * hepsi aynı filtreden geçer; IDOR'a karşı tek kaynak).
 *
 * 1) Sınıf tavanı HER ZAMAN uygulanır (kayıt kapsamı ayarından bağımsız):
 *    Halka Açık + Kurum İçi: document:view yeterli; Gizli: document:classified:confidential;
 *    Çok Gizli: document:classified:secret.
 * 2) Kapsam: scope:org → kurum geneli; değilse sahip / oluşturan / direktörlük üyeliği /
 *    nesne erişimi (kişi veya direktörlük) ya da YAYIMLANMIŞ Halka Açık/Kurum İçi doküman.
 * 3) Düzenleme: document:edit + (scope:org | sahip | oluşturan | düzenleme yetkili nesne erişimi).
 * Silinmiş doküman hiçbir listede görünmez.
 */
export interface DocActor {
    userId: string;
    permissions: string[];
    directorateIds: string[];
}

export const CLASSIFICATION_LABELS: Record<DocumentClassification, string> = {
    PUBLIC: 'Halka Açık',
    INTERNAL: 'Kurum İçi',
    CONFIDENTIAL: 'Gizli',
    SECRET: 'Çok Gizli',
};

export function allowedClassifications(perms: readonly string[]): DocumentClassification[] {
    const out: DocumentClassification[] = ['PUBLIC', 'INTERNAL'];
    if (matchesPermission(perms, 'document:classified:confidential')) out.push('CONFIDENTIAL');
    if (matchesPermission(perms, 'document:classified:secret')) out.push('SECRET');
    return out;
}

export function canUseClassification(perms: readonly string[], c: DocumentClassification): boolean {
    return allowedClassifications(perms).includes(c);
}

export function hasOrgDocScope(perms: readonly string[]): boolean {
    return matchesPermission(perms, 'scope:org');
}

export function documentViewWhere(a: DocActor): Prisma.DocumentWhereInput {
    const base: Prisma.DocumentWhereInput = { deletedAt: null, classification: { in: allowedClassifications(a.permissions) } };
    if (hasOrgDocScope(a.permissions)) return base;
    const or: Prisma.DocumentWhereInput[] = [
        { ownerId: a.userId },
        { createdById: a.userId },
        { access: { some: { userId: a.userId } } },
        { status: 'PUBLISHED', classification: { in: ['PUBLIC', 'INTERNAL'] } },
    ];
    if (a.directorateIds.length) {
        or.push({ directorateId: { in: a.directorateIds } });
        or.push({ access: { some: { directorateId: { in: a.directorateIds } } } });
    }
    return { AND: [base, { OR: or }] };
}

export function documentEditWhere(a: DocActor): Prisma.DocumentWhereInput {
    const view = documentViewWhere(a);
    if (hasOrgDocScope(a.permissions)) return view;
    const or: Prisma.DocumentWhereInput[] = [
        { ownerId: a.userId },
        { createdById: a.userId },
        { access: { some: { userId: a.userId, canEdit: true } } },
    ];
    if (a.directorateIds.length) or.push({ access: { some: { directorateId: { in: a.directorateIds }, canEdit: true } } });
    return { AND: [view, { OR: or }] };
}

/**
 * Onay kuyruğu: incelemedeki, görebildiğim ve görev ayrılığı gereği karar verebileceğim dokümanlar
 * (gönderen ve güncel sürümü yükleyen onaylayamaz).
 */
export function documentReviewQueueWhere(a: DocActor): Prisma.DocumentWhereInput {
    return {
        AND: [
            documentViewWhere(a),
            { status: 'IN_REVIEW' },
            { NOT: { submittedById: a.userId } },
            { NOT: { currentVersion: { uploadedById: a.userId } } },
        ],
    };
}
