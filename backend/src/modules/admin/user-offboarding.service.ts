import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma';
import { matchesPermission } from '../../common/util/permission-match';

/**
 * Kullanıcı ayrılışı (offboarding): üzerindeki AÇIK işleri başka kullanıcılara devret + pasifleştir.
 *
 * Neden kalıcı silme değil: kullanıcı; aksiyon/kontrol/risk sahipliği (FK Restrict) ve denetim izi
 * kayıtlarıyla bağlı. Kalıcı silme ya FK hatasıyla düşer ya da (SetNull alanlarda) kayıtları sessizce
 * sahipsiz bırakır. SPK/KVKK gereği denetim izi korunur → yalnız hiç geçmişi olmayan kullanıcı silinir.
 *
 * Devredilen: yalnız AÇIK işler (kapalı/iptal/silinmiş kayıtlar geçmiştir, dokunulmaz). "Oluşturan",
 * "aktarımı yapan", "karar veren" gibi geçmiş alanları DEVREDİLMEZ — değiştirmek denetim izini tahrif eder.
 *
 * Görev ayrılığı: devralan kişi aynı kayıtta karşı kontrolcü rolündeyse (1. = 2. kontrolcü olur) devir
 * reddedilir; o kategori için başka bir kişi seçilmesi istenir.
 */

export const OFFBOARD_CATEGORIES = [
    'ACTION_OWNER', 'ACTION_FIRST_CONTROLLER', 'ACTION_SECOND_CONTROLLER',
    'FINDING_ASSIGNEE', 'FINDING_FIRST_CONTROLLER', 'FINDING_SECOND_CONTROLLER',
    'FOLLOW_UP_ASSIGNEE', 'FOLLOW_UP_SECOND_CONTROLLER',
    'CONTROL_TEST_ASSIGNEE', 'CONTROL_TEST_SECOND_CONTROLLER',
    'SCOPE_ASSIGNEE', 'SCOPE_SECOND_CONTROLLER',
    'PLAN_DRAFT_ASSIGNEE', 'PLAN_DRAFT_SECOND_CONTROLLER',
    'CONTROL_OWNER', 'CONTROL_TEST_PERFORMER', 'CONTROL_REVIEWER',
    'RISK_OWNER', 'RISK_RESPONSIBLE', 'RISK_MGMT_CONTROL_OWNER', 'GMY_RESPONSIBLE',
    'DOCUMENT_OWNER',
] as const;
export type OffboardCategory = typeof OFFBOARD_CATEGORIES[number];

export const OFFBOARD_CATEGORY_LABELS: Record<OffboardCategory, string> = {
    ACTION_OWNER: 'Aksiyon sahipliği',
    ACTION_FIRST_CONTROLLER: 'Aksiyon — 1. kontrolcü',
    ACTION_SECOND_CONTROLLER: 'Aksiyon — 2. kontrolcü',
    FINDING_ASSIGNEE: 'Bulgu sorumlusu',
    FINDING_FIRST_CONTROLLER: 'Bulgu — 1. kontrolcü',
    FINDING_SECOND_CONTROLLER: 'Bulgu — 2. kontrolcü',
    FOLLOW_UP_ASSIGNEE: 'Takip çalışması sorumlusu',
    FOLLOW_UP_SECOND_CONTROLLER: 'Takip — 2. kontrolcü',
    CONTROL_TEST_ASSIGNEE: 'Kontrol testi — 1. kontrolcü',
    CONTROL_TEST_SECOND_CONTROLLER: 'Kontrol testi — 2. kontrolcü',
    SCOPE_ASSIGNEE: 'Yıllık kapsam — 1. kontrolcü',
    SCOPE_SECOND_CONTROLLER: 'Yıllık kapsam — 2. kontrolcü',
    PLAN_DRAFT_ASSIGNEE: 'Yıllık plan taslağı — 1. kontrolcü',
    PLAN_DRAFT_SECOND_CONTROLLER: 'Yıllık plan taslağı — 2. kontrolcü',
    CONTROL_OWNER: 'Kontrol sahipliği',
    CONTROL_TEST_PERFORMER: 'Kontrol — test yapan',
    CONTROL_REVIEWER: 'Kontrol — gözden geçiren',
    RISK_OWNER: 'Risk sahipliği',
    RISK_RESPONSIBLE: 'Risk sorumlusu',
    RISK_MGMT_CONTROL_OWNER: 'Risk yönetimi kontrolü sahipliği',
    GMY_RESPONSIBLE: 'GMY sorumlusu',
    DOCUMENT_OWNER: 'Doküman sahipliği',
};

// Açık iş filtreleri — kapalı/iptal/silinmiş kayıtlar geçmiştir.
const ACTION_OPEN: Prisma.ActionWhereInput = { deletedAt: null, status: { notIn: ['KAPATILDI', 'IPTAL', 'CLOSED', 'COMPLETED'] } };
const FINDING_OPEN: Prisma.FindingWhereInput = { deletedAt: null, status: { notIn: ['CLOSED', 'VERIFIED'] } };
const FOLLOW_UP_OPEN: Prisma.FindingFollowUpWhereInput = { deletedAt: null, status: { notIn: ['ONAYLANDI', 'IPTAL'] } };
const TEST_OPEN: Prisma.ControlTestWhereInput = { deletedAt: null, status: { notIn: ['ONAYLANDI', 'IPTAL', 'KAPSAM_DISI'] } };
const scopeOpen = (): Prisma.ControlYearScopeWhereInput => ({ status: 'ACTIVE', year: { gte: new Date().getFullYear() } });

type Db = Prisma.TransactionClient | PrismaService;

/** Kategori → tablo/alan ve "karşı kontrolcü" alanı (görev ayrılığı denetimi için). */
interface CategoryDef {
    model: 'action' | 'finding' | 'findingFollowUp' | 'controlTest' | 'controlYearScope' | 'annualPlanDraftItem'
        | 'control' | 'risk' | 'riskManagementControl' | 'gmy' | 'document';
    entityType: string;
    field: string;
    open: () => Record<string, unknown>;
    /** Aynı kayıtta devralanın bulunmaması gereken alan (1. ↔ 2. kontrolcü). */
    counterpart?: string;
    /** Devralanda beklenen izin (yoksa UYARI — engel değil). */
    expectedPermission?: string[];
}

const DEFS: Record<OffboardCategory, CategoryDef> = {
    ACTION_OWNER: { model: 'action', entityType: 'Action', field: 'ownerId', open: () => ACTION_OPEN },
    ACTION_FIRST_CONTROLLER: { model: 'action', entityType: 'Action', field: 'firstControllerId', open: () => ACTION_OPEN, counterpart: 'secondControllerId' },
    ACTION_SECOND_CONTROLLER: { model: 'action', entityType: 'Action', field: 'secondControllerId', open: () => ACTION_OPEN, counterpart: 'firstControllerId' },
    FINDING_ASSIGNEE: { model: 'finding', entityType: 'Finding', field: 'assigneeId', open: () => FINDING_OPEN },
    FINDING_FIRST_CONTROLLER: { model: 'finding', entityType: 'Finding', field: 'firstControllerId', open: () => FINDING_OPEN, counterpart: 'secondControllerId' },
    FINDING_SECOND_CONTROLLER: { model: 'finding', entityType: 'Finding', field: 'secondControllerId', open: () => FINDING_OPEN, counterpart: 'firstControllerId' },
    FOLLOW_UP_ASSIGNEE: { model: 'findingFollowUp', entityType: 'FindingFollowUp', field: 'assigneeId', open: () => FOLLOW_UP_OPEN, counterpart: 'secondControllerId' },
    FOLLOW_UP_SECOND_CONTROLLER: { model: 'findingFollowUp', entityType: 'FindingFollowUp', field: 'secondControllerId', open: () => FOLLOW_UP_OPEN, counterpart: 'assigneeId' },
    CONTROL_TEST_ASSIGNEE: { model: 'controlTest', entityType: 'ControlTest', field: 'assigneeId', open: () => TEST_OPEN, counterpart: 'secondControllerId', expectedPermission: ['control:test', 'test:execute'] },
    CONTROL_TEST_SECOND_CONTROLLER: { model: 'controlTest', entityType: 'ControlTest', field: 'secondControllerId', open: () => TEST_OPEN, counterpart: 'assigneeId', expectedPermission: ['control:approve'] },
    SCOPE_ASSIGNEE: { model: 'controlYearScope', entityType: 'ControlYearScope', field: 'assigneeId', open: scopeOpen, counterpart: 'secondControllerId', expectedPermission: ['control:test', 'test:execute'] },
    SCOPE_SECOND_CONTROLLER: { model: 'controlYearScope', entityType: 'ControlYearScope', field: 'secondControllerId', open: scopeOpen, counterpart: 'assigneeId', expectedPermission: ['control:approve'] },
    PLAN_DRAFT_ASSIGNEE: { model: 'annualPlanDraftItem', entityType: 'AnnualPlanDraftItem', field: 'assigneeId', open: () => ({}), counterpart: 'secondControllerId' },
    PLAN_DRAFT_SECOND_CONTROLLER: { model: 'annualPlanDraftItem', entityType: 'AnnualPlanDraftItem', field: 'secondControllerId', open: () => ({}), counterpart: 'assigneeId' },
    CONTROL_OWNER: { model: 'control', entityType: 'Control', field: 'ownerId', open: () => ({ deletedAt: null }) },
    CONTROL_TEST_PERFORMER: { model: 'control', entityType: 'Control', field: 'testPerformerId', open: () => ({ deletedAt: null }), counterpart: 'reviewerId' },
    CONTROL_REVIEWER: { model: 'control', entityType: 'Control', field: 'reviewerId', open: () => ({ deletedAt: null }), counterpart: 'testPerformerId' },
    RISK_OWNER: { model: 'risk', entityType: 'Risk', field: 'ownerId', open: () => ({ deletedAt: null }) },
    RISK_RESPONSIBLE: { model: 'risk', entityType: 'Risk', field: 'riskSorumlusuId', open: () => ({ deletedAt: null }) },
    RISK_MGMT_CONTROL_OWNER: { model: 'riskManagementControl', entityType: 'RiskManagementControl', field: 'ownerId', open: () => ({ isActive: true }) },
    GMY_RESPONSIBLE: { model: 'gmy', entityType: 'Gmy', field: 'responsibleUserId', open: () => ({ isActive: true }) },
    // Doküman Yönetimi (2026-12): silinmemiş dokümanın sahipliği açık iştir (arşivlenmiş dahil — sorumlu kalmalı).
    DOCUMENT_OWNER: { model: 'document', entityType: 'Document', field: 'ownerId', open: () => ({ deletedAt: null }), expectedPermission: ['document:edit'] },
};

export interface OffboardConflictRecord {
    /** `${kategori}:${kayıtId}` — recordOverrides anahtarı. */
    key: string;
    id: string;
    label: string;
    /** Bu kayıt için ayrıca seçilen devralan (yoksa kategori devralanı geçerli). */
    overrideUserId: string | null;
    /** Etkin devralan hâlâ aynı kayıtta karşı kontrolcü mü (ya da devralan yok mu). */
    conflict: boolean;
}

export interface OffboardPlanCategory {
    key: OffboardCategory;
    label: string;
    count: number;
    targetUserId: string | null;
    targetName: string | null;
    /** Görev ayrılığı nedeniyle hâlâ devredilemeyen kayıt sayısı (kayıt bazlı seçimler sonrası). */
    conflicts: number;
    /** Kategori devralanıyla çakışan kayıtlar — kayıt kayıt veya toplu başka kişiye devredilebilir. */
    conflictRecords: OffboardConflictRecord[];
    warning: string | null;
}

export type OffboardMode = 'DEACTIVATE' | 'DELETE';

export interface OffboardInput {
    targetUserId?: string | null;
    overrides?: Record<string, string>;
    /** `${kategori}:${kayıtId}` → devralan (görev ayrılığı çakışan kayıtlar için). */
    recordOverrides?: Record<string, string>;
    reason?: string;
    mode?: OffboardMode;
}

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const short = (t?: string | null, n = 60) => (t ?? '').length > n ? `${(t ?? '').slice(0, n - 1)}…` : (t ?? '');

/** Çakışan kaydın ekranda tanınacağı kısa etiket (kod + ad). */
const RECORD_LABELS: Partial<Record<CategoryDef['model'], { select: Record<string, unknown>; text: (r: any) => string }>> = {
    action: { select: { actionId: true, description: true }, text: r => `${r.actionId} — ${short(r.description)}` },
    finding: { select: { findingId: true, description: true }, text: r => `${r.findingId} — ${short(r.description)}` },
    findingFollowUp: { select: { followUpId: true }, text: r => r.followUpId },
    controlTest: { select: { testNo: true, control: { select: { name: true } } }, text: r => `${r.testNo} — ${short(r.control?.name)}` },
    controlYearScope: { select: { year: true, code: true, control: { select: { controlId: true, name: true } } }, text: r => `${r.code ?? r.control?.controlId} · ${r.year} — ${short(r.control?.name)}` },
    annualPlanDraftItem: { select: { draft: { select: { year: true } }, control: { select: { controlId: true, name: true } } }, text: r => `${r.control?.controlId} · ${r.draft?.year} taslağı — ${short(r.control?.name)}` },
    control: { select: { controlId: true, name: true }, text: r => `${r.controlId} — ${short(r.name)}` },
    document: { select: { code: true, title: true }, text: r => `${r.code} — ${short(r.title)}` },
};

@Injectable()
export class UserOffboardingService {
    constructor(private prisma: PrismaService) { }

    private delegate(db: Db, model: CategoryDef['model']) {
        return (db as any)[model] as {
            count(args: unknown): Promise<number>;
            findMany(args: unknown): Promise<Array<Record<string, any> & { id: string }>>;
            updateMany(args: unknown): Promise<{ count: number }>;
        };
    }

    private where(cat: OffboardCategory, userId: string) {
        const d = DEFS[cat];
        return { ...d.open(), [d.field]: userId };
    }

    /** Kullanıcının açık iş sayıları (sıfır olanlar dahil değil). */
    async workload(userId: string, db: Db = this.prisma): Promise<Array<{ key: OffboardCategory; count: number }>> {
        // Sıralı: transaction istemcisinde eşzamanlı sorgu pg tarafından kullanımdan kaldırılıyor.
        const rows: Array<{ key: OffboardCategory; count: number }> = [];
        for (const key of OFFBOARD_CATEGORIES) {
            const count = await this.delegate(db, DEFS[key].model).count({ where: this.where(key, userId) });
            if (count > 0) rows.push({ key, count });
        }
        return rows;
    }

    /**
     * Geçmiş referansları (devredilmeyen): kalıcı silmeyi engeller; varsa silme "silindi" işaretine döner.
     * Sayım tüm FK alanlarını + FK'sız kullanıcı-id alanlarını kapsar.
     */
    async historyRefs(userId: string, db: Db = this.prisma): Promise<number> {
        const q = (db as any);
        const queries: Array<() => Promise<number>> = [
            () => q.auditLog.count({ where: { userId } }),
            () => q.action.count({ where: { OR: [{ ownerId: userId }, { firstControllerId: userId }, { secondControllerId: userId }] } }),
            () => q.finding.count({ where: { OR: [{ assigneeId: userId }, { firstControllerId: userId }, { secondControllerId: userId }] } }),
            () => q.findingFollowUp.count({ where: { OR: [{ assigneeId: userId }, { secondControllerId: userId }] } }),
            () => q.controlTest.count({ where: { OR: [{ assigneeId: userId }, { secondControllerId: userId }] } }),
            () => q.controlYearScope.count({ where: { OR: [{ assigneeId: userId }, { secondControllerId: userId }, { addedById: userId }, { removedById: userId }] } }),
            () => q.annualPlanDraft.count({ where: { OR: [{ updatedById: userId }, { lastAppliedById: userId }, { submittedById: userId }, { approvedById: userId }, { decidedById: userId }] } }),
            () => q.control.count({ where: { OR: [{ ownerId: userId }, { testPerformerId: userId }, { reviewerId: userId }, { secondControllerId: userId }] } }),
            () => q.risk.count({ where: { OR: [{ ownerId: userId }, { riskSorumlusuId: userId }] } }),
            () => q.riskProposal.count({ where: { requestedById: userId } }),
            () => q.riskSimulation.count({ where: { createdById: userId } }),
            () => q.riskSimulationScenario.count({ where: { createdById: userId } }),
            () => q.riskSimulationTest.count({ where: { OR: [{ startedById: userId }, { finishedById: userId }] } }),
            () => q.riskSimulationTransfer.count({ where: { performedById: userId } }),
            () => q.riskSimulationTransferRequest.count({ where: { OR: [{ requestedById: userId }, { decidedById: userId }] } }),
            () => q.simulationMethodology.count({ where: { createdById: userId } }),
            () => q.riskManagementControl.count({ where: { ownerId: userId } }),
            () => q.gmy.count({ where: { responsibleUserId: userId } }),
            () => q.directorateMembership.count({ where: { createdById: userId } }),
            // BTİK planlama (2026-12): yıl bazlı ekip/kapasite profili (FK) ve import/senaryo/revizyon kayıtları geçmiştir.
            () => q.planningTeamMember.count({ where: { userId } }),
            () => q.planningImportJob.count({ where: { createdById: userId } }),
            () => q.planningScenario.count({ where: { createdById: userId } }),
            () => q.annualPlanRevision.count({ where: { approvedById: userId } }),
            () => q.controlVersion.count({ where: { createdById: userId } }),
            // Doküman Yönetimi (2026-12): oluşturma/yükleme/sahiplik geçmişi. (Nesne erişim izni geçmiş değildir; tam silmede cascade.)
            () => q.document.count({ where: { OR: [{ ownerId: userId }, { createdById: userId }] } }),
            () => q.documentVersion.count({ where: { uploadedById: userId } }),
            // Doküman karşılaştırma (Aşama 3): karşılaştırma, geçici yükleme ve değişiklik değerlendirmesi geçmiştir.
            () => q.docComparison.count({ where: { createdById: userId } }),
            () => q.docTempUpload.count({ where: { createdById: userId } }),
            () => q.docComparisonChange.count({ where: { reviewedById: userId } }),
            () => q.docComparisonAiRun.count({ where: { createdById: userId } }),
        ];
        let total = 0;
        for (const run of queries) total += await run(); // sıralı (transaction istemcisi)
        return total;
    }

    private async loadUser(id: string, db: Db = this.prisma) {
        const u = await db.user.findUnique({ where: { id }, include: { role: true } });
        if (!u || u.deletedAt) throw new NotFoundException('Kullanıcı bulunamadı');
        return u;
    }

    private async assertNotLastAdmin(user: { id: string; isActive: boolean; role: { name: string } }, db: Db) {
        if (user.role.name !== 'SYSTEM_ADMIN' || !user.isActive) return;
        const others = await db.user.count({ where: { isActive: true, role: { name: 'SYSTEM_ADMIN' }, id: { not: user.id } } });
        if (others === 0) throw new BadRequestException('Son aktif Sistem Yöneticisi pasifleştirilemez veya silinemez.');
    }

    /**
     * Önizleme / doğrulama: kategori başına sayı, devralan, görev ayrılığı çakışan kayıtlar (kayıt bazlı
     * seçimlerle birlikte), izin uyarısı. Devralan verilmezse yalnız iş yükü döner.
     */
    async plan(userId: string, input: OffboardInput = {}, db: Db = this.prisma) {
        const user = await this.loadUser(userId, db);
        const work = await this.workload(userId, db);
        const recordOverrides = input.recordOverrides ?? {};
        const targetOf = (c: OffboardCategory) => input.overrides?.[c] ?? input.targetUserId ?? null;
        const targetIds = [...new Set([
            ...work.map(w => targetOf(w.key)),
            ...Object.values(recordOverrides),
        ].filter((x): x is string => !!x))];
        const targetUsers = targetIds.length
            ? await db.user.findMany({ where: { id: { in: targetIds } }, include: { role: true } })
            : [];
        const byId = new Map(targetUsers.map(t => [t.id, t]));
        const errors: string[] = [];
        for (const tid of targetIds) {
            const t = byId.get(tid);
            if (!t || t.deletedAt) errors.push('Geçersiz devralan: seçilen kullanıcı bulunamadı.');
            else if (!t.isActive) errors.push(`Devralan pasif: ${fullName(t)}.`);
            else if (t.id === userId) errors.push('Kullanıcı işlerini kendisine devredemez.');
        }

        const categories: OffboardPlanCategory[] = [];
        for (const w of work) {
            const def = DEFS[w.key];
            const tid = targetOf(w.key);
            const t = tid ? byId.get(tid) : undefined;
            const conflictRecords: OffboardConflictRecord[] = [];
            if (tid && def.counterpart) {
                // Kategori devralanının karşı kontrolcü olduğu kayıtlar: kayıt bazlı başka kişi seçilmeli.
                const lab = RECORD_LABELS[def.model];
                const rows = await this.delegate(db, def.model).findMany({
                    where: { ...this.where(w.key, userId), [def.counterpart]: tid },
                    select: { id: true, [def.counterpart]: true, ...(lab?.select ?? {}) },
                    orderBy: { id: 'asc' },
                });
                for (const r of rows) {
                    const key = `${w.key}:${r.id}`;
                    const ov = recordOverrides[key] ?? null;
                    const eff = ov ?? tid;
                    conflictRecords.push({ key, id: r.id, label: lab ? lab.text(r) : r.id, overrideUserId: ov, conflict: eff === r[def.counterpart] });
                }
            }
            let warning: string | null = null;
            if (t && def.expectedPermission) {
                const perms = Array.isArray(t.role.permissions) ? (t.role.permissions as unknown[]).filter((p): p is string => typeof p === 'string') : [];
                if (!def.expectedPermission.some(p => matchesPermission(perms, p))) {
                    warning = `${fullName(t)} rolünde ${def.expectedPermission.join(' / ')} izni yok — devralınan işi yürütemeyebilir.`;
                }
            }
            categories.push({
                key: w.key, label: OFFBOARD_CATEGORY_LABELS[w.key], count: w.count,
                targetUserId: tid, targetName: t ? fullName(t) : null,
                conflicts: conflictRecords.filter(r => r.conflict).length, conflictRecords, warning,
            });
        }

        const historyRefs = await this.historyRefs(userId, db);
        return {
            user: { id: user.id, name: fullName(user), role: user.role.name, isActive: user.isActive },
            categories,
            totalOpen: categories.reduce((a, c) => a + c.count, 0),
            errors,
            // Geçmişi yoksa silme kaydı tamamen kaldırır; varsa "silindi" işareti (adı geçmişte kalır).
            // Devredilecek iş varsa kişi devir kayıtlarında anılır → tamamen silinmez (finalizeDelete ile aynı kural).
            canHardDelete: historyRefs === 0 && categories.length === 0,
        };
    }

    /**
     * Açık işleri devret, ardından kullanıcıyı pasifleştir (DEACTIVATE) veya sil (DELETE) — tek transaction,
     * kayıt başına denetim izli. Görev ayrılığı çakışan kayıtlar kayıt bazlı devralanla çözülmeden işlem yapılmaz.
     */
    async offboard(userId: string, actorId: string, input: OffboardInput) {
        if (userId === actorId) throw new BadRequestException('Kendi hesabınızı devredemez, pasifleştiremez veya silemezsiniz.');
        const mode: OffboardMode = input.mode ?? 'DEACTIVATE';
        return this.prisma.$transaction(async (tx) => {
            const user = await this.loadUser(userId, tx);
            await this.assertNotLastAdmin(user, tx);
            const plan = await this.plan(userId, input, tx);
            if (plan.errors.length) throw new BadRequestException(plan.errors.join(' '));
            const missing = plan.categories.filter(c => !c.targetUserId);
            if (missing.length) throw new BadRequestException(`Devralan seçilmedi: ${missing.map(c => c.label).join(', ')}.`);
            const conflicted = plan.categories.filter(c => c.conflicts > 0);
            if (conflicted.length) {
                throw new ConflictException(
                    `Görev ayrılığı: ${conflicted.map(c => `${c.label} (${c.conflicts} kayıtta devralan zaten karşı kontrolcü)`).join('; ')}. Bu kayıtlar için başka bir kişi seçin.`,
                );
            }

            const recordOverrides = input.recordOverrides ?? {};
            const nameOf = new Map<string, string>();
            const transferred: Array<{ key: OffboardCategory; count: number; targetUserId: string }> = [];
            const recordLogs: Prisma.AuditLogCreateManyInput[] = [];
            for (const c of plan.categories) {
                const def = DEFS[c.key];
                const ids = (await this.delegate(tx, def.model).findMany({ where: this.where(c.key, userId), select: { id: true } })).map(r => r.id);
                // Kayıt bazlı seçimler kategori devralanını geçersiz kılar; devralana göre grupla.
                const groups = new Map<string, string[]>();
                for (const id of ids) {
                    const target = recordOverrides[`${c.key}:${id}`] ?? c.targetUserId!;
                    groups.set(target, [...(groups.get(target) ?? []), id]);
                }
                for (const [target, gids] of groups) {
                    const data: Record<string, unknown> = { [def.field]: target };
                    if (c.key === 'RISK_RESPONSIBLE') {
                        // Risk sorumlusu adının gösterim kopyası da güncellenir.
                        if (!nameOf.has(target)) {
                            const u = await tx.user.findUnique({ where: { id: target }, select: { firstName: true, lastName: true } });
                            nameOf.set(target, u ? fullName(u) : '');
                        }
                        data.riskSorumlusu = nameOf.get(target);
                    }
                    // Karşı kontrolcü yarış koşuluna karşı: aynı kişiye 1. ve 2. kontrolcülük asla yazılmaz.
                    // (SQL'de NULL <> x bilinmez döner; karşı kontrolcüsü boş kayıtlar da kapsanmalı.)
                    const guard = def.counterpart ? { OR: [{ [def.counterpart]: null }, { [def.counterpart]: { not: target } }] } : {};
                    const res = await this.delegate(tx, def.model).updateMany({ where: { id: { in: gids }, [def.field]: userId, ...guard }, data });
                    if (res.count !== gids.length) {
                        throw new ConflictException('Kayıtlar devir sırasında değişti; önizlemeyi yenileyip tekrar deneyin.');
                    }
                    transferred.push({ key: c.key, count: res.count, targetUserId: target });
                    for (const id of gids) {
                        recordLogs.push({
                            userId: actorId, action: 'OWNERSHIP_REASSIGN', entityType: def.entityType, entityId: id,
                            oldValue: { field: def.field, userId }, newValue: { field: def.field, userId: target, reason: 'USER_OFFBOARD', offboardedUserId: userId },
                        });
                    }
                }
            }
            if (recordLogs.length) await tx.auditLog.createMany({ data: recordLogs });

            await tx.user.update({ where: { id: userId }, data: { isActive: false } });
            await tx.refreshToken.deleteMany({ where: { userId } });
            await tx.auditLog.create({
                data: {
                    userId: actorId, action: 'USER_OFFBOARD', entityType: 'User', entityId: userId,
                    oldValue: { isActive: user.isActive, roleName: user.role.name },
                    newValue: { isActive: false, mode, reason: input.reason ?? null, transferred: transferred as unknown as Prisma.InputJsonValue },
                },
            });
            // Devredilen iş varsa kişi bu kayıtların geçmişinde (denetim izi) anılır → adı korunmalı: tamamen silinmez.
            const deleted = mode === 'DELETE' ? await this.finalizeDelete(user, actorId, input.reason, tx, transferred.length > 0) : null;
            return {
                deactivated: true,
                deleted: deleted?.deleted ?? false, hardDeleted: deleted?.hard ?? false,
                transferred: transferred.map(t => ({ ...t, label: OFFBOARD_CATEGORY_LABELS[t.key] })),
            };
        });
    }

    /**
     * Silme (açık işi olmayan kullanıcı): geçmişi yoksa kayıt tamamen kaldırılır; varsa "silindi" olarak
     * işaretlenir — listelerden ve seçimlerden çıkar, giriş yapamaz, e-postası yeni kullanıcı için boşalır,
     * adı geçmiş kayıtlarda kalır (SPK izlenebilirliği; kullanıcı kararı 2026-12-01).
     */
    async deleteUser(userId: string, actorId: string, reason?: string) {
        if (userId === actorId) throw new BadRequestException('Kendi hesabınızı silemezsiniz.');
        return this.prisma.$transaction(async (tx) => {
            const user = await this.loadUser(userId, tx);
            await this.assertNotLastAdmin(user, tx);
            if ((await this.workload(userId, tx)).length) {
                throw new ConflictException('Kullanıcının üzerinde açık işler var. Önce işleri devredin ("Devret ve Sil").');
            }
            await tx.user.update({ where: { id: userId }, data: { isActive: false } });
            await tx.refreshToken.deleteMany({ where: { userId } });
            const r = await this.finalizeDelete(user, actorId, reason, tx);
            return { deleted: true, hardDeleted: r.hard };
        });
    }

    private async finalizeDelete(
        user: { id: string; email: string; firstName: string; lastName: string; role: { name: string } },
        actorId: string, reason: string | undefined, tx: Prisma.TransactionClient, hadWork = false,
    ) {
        const hard = !hadWork && (await this.historyRefs(user.id, tx)) === 0;
        if (hard) {
            await tx.user.delete({ where: { id: user.id } }); // RefreshToken ve DirectorateMembership cascade
        } else {
            await tx.user.update({
                where: { id: user.id },
                data: {
                    deletedAt: new Date(), isActive: false,
                    // E-posta tekil: silinen hesabın adresi yeni kullanıcıya açılır (asıl adres denetim kaydında).
                    email: `silinmis+${user.id}@silinmis.invalid`,
                    ldapUsername: null, ldapDn: null, ldapConnectionId: null,
                },
            });
        }
        await tx.auditLog.create({
            data: {
                userId: actorId, action: 'USER_DELETE', entityType: 'User', entityId: user.id,
                oldValue: { firstName: user.firstName, lastName: user.lastName, email: user.email, roleName: user.role.name },
                newValue: { hard, reason: reason ?? null },
            },
        });
        return { deleted: true, hard };
    }
}
