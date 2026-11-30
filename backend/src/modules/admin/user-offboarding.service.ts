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
        | 'control' | 'risk' | 'riskManagementControl' | 'gmy';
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
};

export interface OffboardPlanCategory {
    key: OffboardCategory;
    label: string;
    count: number;
    targetUserId: string | null;
    targetName: string | null;
    /** Görev ayrılığı çakışması: devralan bu kayıtlarda zaten karşı kontrolcü. */
    conflicts: number;
    warning: string | null;
}

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();

@Injectable()
export class UserOffboardingService {
    constructor(private prisma: PrismaService) { }

    private delegate(db: Db, model: CategoryDef['model']) {
        return (db as any)[model] as {
            count(args: unknown): Promise<number>;
            findMany(args: unknown): Promise<Array<{ id: string }>>;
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
     * Geçmiş referansları (devredilmeyen): kalıcı silmeyi engeller. Kayıtların kendisi değişmez.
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
        ];
        let total = 0;
        for (const run of queries) total += await run(); // sıralı (transaction istemcisi)
        return total;
    }

    private async loadUser(id: string, db: Db = this.prisma) {
        const u = await db.user.findUnique({ where: { id }, include: { role: true } });
        if (!u) throw new NotFoundException('Kullanıcı bulunamadı');
        return u;
    }

    private async assertNotLastAdmin(user: { id: string; isActive: boolean; role: { name: string } }, db: Db) {
        if (user.role.name !== 'SYSTEM_ADMIN' || !user.isActive) return;
        const others = await db.user.count({ where: { isActive: true, role: { name: 'SYSTEM_ADMIN' }, id: { not: user.id } } });
        if (others === 0) throw new BadRequestException('Son aktif Sistem Yöneticisi pasifleştirilemez veya silinemez.');
    }

    /** Hedefleri çöz: kategori bazlı seçim > varsayılan devralan. */
    private resolveTargets(categories: OffboardCategory[], defaultTargetId?: string | null, overrides?: Record<string, string>) {
        const map = new Map<OffboardCategory, string | null>();
        for (const c of categories) map.set(c, overrides?.[c] ?? defaultTargetId ?? null);
        return map;
    }

    /**
     * Önizleme / doğrulama: kategori başına sayı, devralan, görev ayrılığı çakışması, izin uyarısı.
     * `targetUserId` verilmezse yalnız iş yükü döner.
     */
    async plan(userId: string, defaultTargetId?: string | null, overrides?: Record<string, string>, db: Db = this.prisma) {
        const user = await this.loadUser(userId, db);
        const work = await this.workload(userId, db);
        const targets = this.resolveTargets(work.map(w => w.key), defaultTargetId, overrides);
        const targetIds = [...new Set([...targets.values()].filter((x): x is string => !!x))];
        const targetUsers = targetIds.length
            ? await db.user.findMany({ where: { id: { in: targetIds } }, include: { role: true } })
            : [];
        const byId = new Map(targetUsers.map(t => [t.id, t]));
        const errors: string[] = [];
        for (const tid of targetIds) {
            const t = byId.get(tid);
            if (!t) errors.push('Geçersiz devralan: seçilen kullanıcı bulunamadı.');
            else if (!t.isActive) errors.push(`Devralan pasif: ${fullName(t)}.`);
            else if (t.id === userId) errors.push('Kullanıcı işlerini kendisine devredemez.');
        }

        const categories: OffboardPlanCategory[] = [];
        for (const w of work) categories.push(await (async () => {
            const def = DEFS[w.key];
            const tid = targets.get(w.key) ?? null;
            const t = tid ? byId.get(tid) : undefined;
            let conflicts = 0;
            if (tid && def.counterpart) {
                conflicts = await this.delegate(db, def.model).count({ where: { ...this.where(w.key, userId), [def.counterpart]: tid } });
            }
            let warning: string | null = null;
            if (t && def.expectedPermission) {
                const perms = Array.isArray(t.role.permissions) ? (t.role.permissions as unknown[]).filter((p): p is string => typeof p === 'string') : [];
                if (!def.expectedPermission.some(p => matchesPermission(perms, p))) {
                    warning = `${fullName(t)} rolünde ${def.expectedPermission.join(' / ')} izni yok — devralınan işi yürütemeyebilir.`;
                }
            }
            return {
                key: w.key, label: OFFBOARD_CATEGORY_LABELS[w.key], count: w.count,
                targetUserId: tid, targetName: t ? fullName(t) : null, conflicts, warning,
            };
        })());

        const historyRefs = await this.historyRefs(userId, db);
        return {
            user: { id: user.id, name: fullName(user), role: user.role.name, isActive: user.isActive },
            categories,
            totalOpen: categories.reduce((a, c) => a + c.count, 0),
            errors,
            // Geçmişi olmayan (hiç işlem/kayıt bağlantısı olmayan) kullanıcı kalıcı silinebilir.
            canHardDelete: historyRefs === 0,
        };
    }

    /** Açık işleri devret + kullanıcıyı pasifleştir + oturumlarını kapat — tek transaction, denetim izli. */
    async offboard(userId: string, actorId: string, input: { targetUserId?: string | null; overrides?: Record<string, string>; reason?: string }) {
        if (userId === actorId) throw new BadRequestException('Kendi hesabınızı devredip pasifleştiremezsiniz.');
        return this.prisma.$transaction(async (tx) => {
            const user = await this.loadUser(userId, tx);
            await this.assertNotLastAdmin(user, tx);
            const plan = await this.plan(userId, input.targetUserId, input.overrides, tx);
            if (plan.errors.length) throw new BadRequestException(plan.errors.join(' '));
            const missing = plan.categories.filter(c => !c.targetUserId);
            if (missing.length) throw new BadRequestException(`Devralan seçilmedi: ${missing.map(c => c.label).join(', ')}.`);
            const conflicted = plan.categories.filter(c => c.conflicts > 0);
            if (conflicted.length) {
                throw new ConflictException(
                    `Görev ayrılığı: ${conflicted.map(c => `${c.label} (${c.conflicts} kayıtta ${c.targetName} zaten karşı kontrolcü)`).join('; ')}. Bu kategoriler için başka bir kişi seçin.`,
                );
            }

            const transferred: Array<{ key: OffboardCategory; count: number; targetUserId: string }> = [];
            const recordLogs: Prisma.AuditLogCreateManyInput[] = [];
            for (const c of plan.categories) {
                const def = DEFS[c.key];
                const where = this.where(c.key, userId);
                const ids = (await this.delegate(tx, def.model).findMany({ where, select: { id: true } })).map(r => r.id);
                if (!ids.length) continue;
                const data: Record<string, unknown> = { [def.field]: c.targetUserId };
                // Risk sorumlusu adının gösterim kopyası da güncellenir.
                if (c.key === 'RISK_RESPONSIBLE') data.riskSorumlusu = c.targetName;
                const res = await this.delegate(tx, def.model).updateMany({ where: { id: { in: ids }, [def.field]: userId }, data });
                transferred.push({ key: c.key, count: res.count, targetUserId: c.targetUserId! });
                for (const id of ids) {
                    recordLogs.push({
                        userId: actorId, action: 'OWNERSHIP_REASSIGN', entityType: def.entityType, entityId: id,
                        oldValue: { field: def.field, userId }, newValue: { field: def.field, userId: c.targetUserId, reason: 'USER_OFFBOARD', offboardedUserId: userId },
                    });
                }
            }
            if (recordLogs.length) await tx.auditLog.createMany({ data: recordLogs });

            await tx.user.update({ where: { id: userId }, data: { isActive: false } });
            await tx.refreshToken.deleteMany({ where: { userId } });
            await tx.auditLog.create({
                data: {
                    userId: actorId, action: 'USER_OFFBOARD', entityType: 'User', entityId: userId,
                    oldValue: { isActive: user.isActive, roleName: user.role.name },
                    newValue: { isActive: false, reason: input.reason ?? null, transferred: transferred as unknown as Prisma.InputJsonValue },
                },
            });
            return { deactivated: true, transferred: transferred.map(t => ({ ...t, label: OFFBOARD_CATEGORY_LABELS[t.key] })) };
        });
    }

    /**
     * Kalıcı silme: yalnız hiç geçmişi (iş kaydı / denetim izi) olmayan kullanıcı. Diğerleri için
     * "Devret ve Pasifleştir" kullanılır — denetim izi kullanıcıya bağlı kalmalı (SPK/KVKK).
     */
    async hardDelete(userId: string, actorId: string) {
        if (userId === actorId) throw new BadRequestException('Kendi hesabınızı silemezsiniz.');
        return this.prisma.$transaction(async (tx) => {
            const user = await this.loadUser(userId, tx);
            await this.assertNotLastAdmin(user, tx);
            const open = await this.workload(userId, tx);
            if (open.length) {
                throw new ConflictException('Kullanıcının üzerinde açık işler var. Önce işleri devredip pasifleştirin.');
            }
            if (await this.historyRefs(userId, tx)) {
                throw new ConflictException('Kullanıcının geçmiş işlem ve denetim kayıtları var; denetim izi korunacağı için kalıcı silinemez. "Devret ve Pasifleştir" kullanın.');
            }
            await tx.user.delete({ where: { id: userId } }); // RefreshToken ve DirectorateMembership cascade
            await tx.auditLog.create({
                data: {
                    userId: actorId, action: 'USER_DELETE', entityType: 'User', entityId: userId,
                    oldValue: { firstName: user.firstName, lastName: user.lastName, roleName: user.role.name },
                },
            });
            return { deleted: true };
        });
    }
}
