import { syncDraftOccurrences } from './planning/draft-occurrences';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ControlFrequency, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma';
import { controllerIneligibility } from '../../common/services/controller-eligibility';
import { AccessScopeService } from '../../common/services/access-scope.service';
import { DirectorateScopeService } from '../../common/services/directorate-scope.service';
import { ControlScopeService } from './control-scope.service';
import { type MonthAssignment } from './month-assignment';
import { computeScopePeriods, computeMonthGroup, filterPeriodsByValidity, monthNumbersToLabels, scopeMonthsFor, usesReferenceMonth } from './control-period.util';
import {
    AnnualPlanDraftItemPatchDto, AnnualPlanWorkspaceQueryDto, ApplyPlanDto, BulkDraftActionDto, SaveDraftItemsDto,
    AnnualPlanTransitionDto, AnnualPlanDecisionDto,
} from './dto/annual-plan.dto';
import { roleNameIn } from '../../common/roles/effective-role';
import { PlanningService } from './planning/planning.service';

/** Taslak kalemindeki BTİK yıla özel planlama alanları (2026-12). */
export const PLANNING_ITEM_FIELDS = [
    'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours', 'secondReviewRequired',
    'priorityCode', 'plannedStartDate', 'plannedEndDate', 'planningNote',
] as const;

interface WorkloadRow {
    controlId: string;
    frequency: ControlFrequency;
    selectedMonths: string[];
    controlDate: Date | null;
    /** Yıla özel referans ay (QUARTERLY/SEMI_ANNUAL/ANNUAL). Verilmezse takvim-sabit varsayılan aylar kullanılır. */
    referenceMonth?: number | null;
    /** Kapsamda zaten görevi olan dönemler (periodKey) — geçmiş olsa da sayılır. */
    existingPeriodKeys?: string[];
}

/**
 * Plan ekranında sayılan dönemler = gerçekte görevi olan veya olacak dönemler. `now` verilirse içinde
 * bulunulan yılın BİTMİŞ dönemleri, görevi yoksa sayılmaz (uygulama/revizyon geçmiş dönem için görev
 * açmaz — control-scope.service computePeriodsForScope). `now` verilmezse saf takvim (birim testleri).
 */
export function countablePeriods(
    row: { frequency: ControlFrequency; selectedMonths: string[]; controlDate: Date | null; referenceMonth?: number | null; existingPeriodKeys?: string[] },
    year: number, now?: Date,
) {
    const periods = computeScopePeriods(row.frequency, year, { selectedMonths: row.selectedMonths, controlDate: row.controlDate, referenceMonth: row.referenceMonth });
    if (!now || year > now.getFullYear()) return periods;
    const existing = new Set(row.existingPeriodKeys ?? []);
    return periods.filter(p => p.end >= now || existing.has(p.periodKey));
}

export interface WorkloadResult {
    controlCount: number;
    totalTasks: number;
    byMonth: number[]; // 12 eleman, index 0 = Ocak
    byFrequency: Record<string, number>;
    adHocCount: number;
    missingScheduleCount: number; // AD_HOC, ne controlDate ne selectedMonths var
    dailyExcludedCount: number; // Geriye dönük API alanı.
    peakMonths: number[]; // en yoğun ay(lar), 0-indeksli
    peakCount: number;
}

/**
 * Bir kontrol kümesinin (yıla göre) iş yükünü hesaplar — TEK saf fonksiyon,
 * hem workspace KPI/grafiği hem preview/apply tarafından kullanılır (Madde
 * 11-12, aynı hesaplama çıktısı şartı). `computeScopePeriods` DIŞINDA yeni
 * bir dönem hesaplama mantığı YOKTUR.
 */
export function computeWorkload(rows: WorkloadRow[], year: number, now?: Date): WorkloadResult {
    const byMonth = new Array(12).fill(0);
    const byFrequency: Record<string, number> = {};
    let totalTasks = 0, adHocCount = 0, missingScheduleCount = 0;

    for (const row of rows) {
        byFrequency[row.frequency] = (byFrequency[row.frequency] ?? 0) + 1;

        if (row.frequency === 'AD_HOC') {
            adHocCount++;
            if (!row.controlDate && row.selectedMonths.length === 0) missingScheduleCount++;
            continue; // Madde 7: AD_HOC kesin toplama varsayımla eklenmez.
        }
        const periods = countablePeriods(row, year, now);
        totalTasks += periods.length;
        for (const p of periods) byMonth[p.targetDate.getMonth()] += 1;
    }

    const peakCount = Math.max(0, ...byMonth);
    const peakMonths = peakCount > 0 ? byMonth.map((c, i) => (c === peakCount ? i : -1)).filter(i => i >= 0) : [];

    return {
        controlCount: rows.length, totalTasks, byMonth, byFrequency,
        adHocCount, missingScheduleCount, dailyExcludedCount: 0, peakMonths, peakCount,
    };
}

interface AssigneeWorkloadRow extends WorkloadRow {
    assigneeId: string | null;
    secondControllerId: string | null;
}

export interface AssigneeWorkloadEntry {
    userId: string; controlCount: number; taskCount: number; byMonth: number[];
}

export interface WorkloadByAssigneeResult {
    byAssignee: AssigneeWorkloadEntry[];
    bySecondController: { userId: string; reviewCount: number }[];
    unassignedControlCount: number;
    unassignedTaskCount: number;
}

/**
 * Kontrolcü bazlı iş yükü — `computeWorkload` ile AYNI `computeScopePeriods`
 * çağrısını kullanır (Madde 12: ikinci bir paralel hesap yazılmaz), yalnızca
 * ay/sıklık yerine kullanıcı bazında toplar. Kontrol sayısı ≠ task sayısı
 * (bir aylık kontrol 12, bir yıllık kontrol 1 task üretir) — "birinci +
 * ikinci kontrolcü" nedeniyle toplam task sayısı ASLA ikiye katlanmaz: her
 * task yalnızca kendi assignee'sinin taskCount'una, kendi secondController'ının
 * reviewCount'una eklenir (aynı task iki farklı sayaca girer, "iki task" olmaz).
 */
export function computeWorkloadByAssignee(rows: AssigneeWorkloadRow[], year: number, now?: Date): WorkloadByAssigneeResult {
    const byAssignee = new Map<string, AssigneeWorkloadEntry>();
    const bySecondController = new Map<string, number>();
    let unassignedControlCount = 0, unassignedTaskCount = 0;

    const touch = (userId: string) => {
        if (!byAssignee.has(userId)) byAssignee.set(userId, { userId, controlCount: 0, taskCount: 0, byMonth: new Array(12).fill(0) });
        return byAssignee.get(userId)!;
    };

    for (const row of rows) {
        if (row.assigneeId) touch(row.assigneeId).controlCount++;
        else unassignedControlCount++;

        let taskCount = 0;
        let monthsHit: number[] = [];
        if (row.frequency === 'AD_HOC') {
            taskCount = 1; // Madde 7: kesin toplama girmez ama kişi bazlı tekil task olarak sayılır
        } else {
            const periods = countablePeriods(row, year, now);
            taskCount = periods.length;
            monthsHit = periods.map(p => p.targetDate.getMonth());
        }

        if (row.assigneeId) {
            const entry = touch(row.assigneeId);
            entry.taskCount += taskCount;
            for (const m of monthsHit) entry.byMonth[m] += 1;
        } else {
            unassignedTaskCount += taskCount;
        }

        if (row.secondControllerId) {
            bySecondController.set(row.secondControllerId, (bySecondController.get(row.secondControllerId) ?? 0) + taskCount);
        }
    }

    return {
        byAssignee: Array.from(byAssignee.values()),
        bySecondController: Array.from(bySecondController.entries()).map(([userId, reviewCount]) => ({ userId, reviewCount })),
        unassignedControlCount, unassignedTaskCount,
    };
}

@Injectable()
export class AnnualPlanService {
    constructor(
        private prisma: PrismaService,
        private scopeService: DirectorateScopeService,
        private controlScopeService: ControlScopeService,
        @Optional() private accessScope?: AccessScopeService,
        @Optional() private planning?: PlanningService,
    ) { }

    /** Arşivlenmiş planlama yılında taslak/plan değiştirilemez (BTİK planlama, 2026-12). */
    private async assertYearOpen(year: number) {
        const y = await (this.prisma as any).planningYear?.findUnique?.({ where: { year } });
        if (y?.status === 'ARCHIVED') throw new ConflictException(`${year} planlama yılı arşivlenmiştir; plan değiştirilemez.`);
    }

    /** Taslak kalemindeki yıla özel planlama değerleri uygulanmış kapsamdan farklı mı (null = değişiklik yok). */
    /**
     * Taslak kalemin test ayları gerçek kapsamdan farklı mı? Takvimde düzensiz bir aya taşıma
     * (referenceMonth null + özel selectedMonths) referans ayı karşılaştırmasıyla yakalanmaz.
     */
    private scheduleMonthsChanged(item: any, realScope: any): boolean {
        if (!realScope || realScope.status !== 'ACTIVE') return false;
        const frequency = item.frequency ?? realScope.frequency;
        if (frequency !== realScope.frequency) return false; // sıklık değişimi ayrıca ele alınır
        if (frequency === 'AD_HOC' && item.frequency && (item.controlDate?.getTime() ?? null) !== (realScope.controlDate?.getTime() ?? null)) return true;
        if (item.referenceMonth == null && !(item.selectedMonths?.length)) return false;
        const next = [...scopeMonthsFor(frequency, item.referenceMonth ?? null, item.selectedMonths ?? [])].sort();
        const current = [...scopeMonthsFor(realScope.frequency, realScope.referenceMonth ?? null, realScope.selectedMonths ?? [])].sort();
        return next.join('|') !== current.join('|');
    }

    private planningDiff(item: any, scope: any): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        for (const f of PLANNING_ITEM_FIELDS) {
            const v = item?.[f];
            if (v === null || v === undefined) continue;
            const cur = scope?.[f];
            const same = v instanceof Date || cur instanceof Date ? (cur ? new Date(cur).getTime() : null) === new Date(v).getTime() : cur === v;
            if (!same) out[f] = v;
        }
        if (Array.isArray(item?.monthAssignments) && JSON.stringify(item.monthAssignments) !== JSON.stringify(scope?.monthAssignments ?? [])) {
            out.monthAssignments = item.monthAssignments;
        }
        return out;
    }

    async listRevisions(year: number) {
        const revs = await this.prisma.annualPlanRevision.findMany({ where: { year }, orderBy: { revisionNo: 'desc' },
            select: { id: true, revisionNo: true, draftRevision: true, status: true, approvedById: true, approvedAt: true, appliedAt: true, totals: true, note: true } });
        const users = await this.prisma.user.findMany({ where: { id: { in: revs.map(r => r.approvedById).filter(Boolean) as string[] } }, select: { id: true, firstName: true, lastName: true } });
        const nm = new Map(users.map(u => [u.id, `${u.firstName} ${u.lastName}`]));
        return revs.map(r => ({ ...r, approvedBy: r.approvedById ? nm.get(r.approvedById) ?? '—' : null }));
    }

    /** İncelemeye gönder (Taslak → İncelemede): plan düzenlemeye kapanır, onaya sunulmadan önce gözden geçirilir. */
    async sendToReview(year: number, userId: string, dto: AnnualPlanTransitionDto) {
        await this.assertYearOpen(year);
        const draft = await this.getOrCreateDraft(year, userId);
        if (!['OPEN', 'CHANGES_REQUESTED', 'APPLIED'].includes(draft.status)) throw new ConflictException('Yalnız taslak/revize edilen plan incelemeye gönderilebilir.');
        if (draft.revision !== dto.expectedRevision) throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyin.');
        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({ where: { id: draft.id, revision: dto.expectedRevision, status: draft.status }, data: { status: 'IN_REVIEW', decisionNote: dto.note?.trim() || null } });
            if (claim.count === 0) throw new ConflictException('Plan durumu değişti. Sayfayı yenileyin.');
            await tx.auditLog.create({ data: { userId, action: 'ANNUAL_PLAN_REVIEW', entityType: 'AnnualPlanDraft', entityId: draft.id, newValue: { year, revision: draft.revision, note: dto.note?.trim() || null } } });
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id } });
        });
    }

    private assertDraftEditable(draft: { status: string }) {
        if (draft.status === 'PENDING_APPROVAL') {
            throw new ConflictException('Plan onay beklerken düzenlenemez. Önce değişiklik talep edilmelidir.');
        }
        if (draft.status === 'APPROVED') {
            throw new ConflictException('Onaylanmış plan düzenlenemez. Önce değişiklik talep edilmelidir.');
        }
        if (draft.status === 'IN_REVIEW') {
            throw new ConflictException('Plan incelemedeyken düzenlenemez. Önce değişiklik talep edilmelidir.');
        }
    }

    private draftMutationData(userId: string) {
        return {
            revision: { increment: 1 }, updatedById: userId, status: 'OPEN' as const,
            submittedAt: null, submittedById: null, approvedAt: null, approvedById: null,
            approvedRevision: null, decisionNote: null, decidedById: null,
            assignmentDecisions: Prisma.DbNull,
        };
    }

    private async resolveAndAssertControlsInScope(
        userId: string, permissions: string[], requested: { scope?: any; directorateId?: string[] },
        controlIds: string[], year?: number,
    ) {
        const resolved = await this.scopeService.resolveScope(userId, permissions, requested);
        if (resolved.appliedScope === 'ORG' || controlIds.length === 0) return resolved;

        const where: any = { id: { in: controlIds }, deletedAt: null };
        if (resolved.appliedScope === 'UNIT') {
            where.directorateId = { in: resolved.directorateIds! };
        } else {
            // MINE — ownerId artık "oluşturan" demek, "atanan kontrolcü" değil
            // (bkz. plan D5). Bu yılın kapsamında kendisine atanmış (assignee/
            // secondController) olan kontroller de MINE'a dahil edilmeli, yoksa
            // yalnızca oluşturan kişi görebilir, gerçek kontrolcü dışlanır.
            where.OR = [
                { ownerId: userId },
                ...(year != null ? [{ yearScopes: { some: { year, OR: [{ assigneeId: userId }, { secondControllerId: userId }] } } }] : []),
            ];
        }

        const authorizedCount = await this.prisma.control.count({ where });
        if (authorizedCount !== controlIds.length) {
            throw new ForbiddenException('Yetkiniz dışındaki kontrolleri planlayamazsınız.');
        }
        return resolved;
    }

    // ─── Taslak getir/oluştur (yıl başına TEK paylaşılan taslak) ─────────────
    async getOrCreateDraft(year: number, userId: string) {
        const existing = await this.prisma.annualPlanDraft.findUnique({ where: { year } });
        if (existing) return existing;
        try {
            return await this.prisma.annualPlanDraft.create({ data: { year, updatedById: userId } });
        } catch (e: any) {
            // Eşzamanlı ilk-oluşturma yarışı — @@unique([year]) kazanan tarafı bulur.
            if (e?.code === 'P2002') return this.prisma.annualPlanDraft.findUniqueOrThrow({ where: { year } });
            throw e;
        }
    }

    async getDraft(year: number, userId: string) {
        const draft = await this.getOrCreateDraft(year, userId);
        this.assertDraftEditable(draft);
        const items = await this.prisma.annualPlanDraftItem.findMany({ where: { draftId: draft.id } });
        return { ...draft, items };
    }

    /**
     * Karar geçmişi: gönderme / onay / değişiklik talebi / uygulama olayları, denetim izinden okunur
     * (ayrı tablo yok — kalıcı kayıt zaten AuditLog). Yeniden eskiye sıralı.
     */
    /**
     * Onay bekleyen plan için "kimin onaylayacağı": onay uç noktasının kurallarıyla aynı —
     * SYSTEM_ADMIN / RISK_CONTROL_MANAGER rolü + control:* izni, aktif ve gönderen kişi hariç.
     */
    private async pendingApprovalInfo(draft: { status: string; submittedAt: Date | null; submittedById: string | null }) {
        if (draft.status !== 'PENDING_APPROVAL') return null;
        const [submitter, candidates] = await Promise.all([
            draft.submittedById
                ? this.prisma.user.findUnique({ where: { id: draft.submittedById }, select: { id: true, firstName: true, lastName: true } })
                : Promise.resolve(null),
            this.prisma.user.findMany({
                where: { isActive: true, role: roleNameIn(['SYSTEM_ADMIN', 'RISK_CONTROL_MANAGER']), ...(draft.submittedById ? { id: { not: draft.submittedById } } : {}) },
                select: { id: true, firstName: true, lastName: true, role: { select: { permissions: true } } },
                orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
            }),
        ]);
        const nm = (u: { firstName: string | null; lastName: string | null }) => `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || '—';
        const canApprove = (perms: unknown) => Array.isArray(perms) && perms.some(p => p === '*' || p === 'control:*');
        return {
            submittedAt: draft.submittedAt,
            submittedBy: submitter ? { id: submitter.id, name: nm(submitter) } : null,
            approvers: candidates.filter(u => canApprove(u.role.permissions)).map(u => ({ id: u.id, name: nm(u) })),
        };
    }

    async getDecisionHistory(year: number) {
        const draft = await this.prisma.annualPlanDraft.findUnique({ where: { year }, select: { id: true } });
        if (!draft) return [];
        const logs = await this.prisma.auditLog.findMany({
            where: {
                entityType: 'AnnualPlanDraft', entityId: draft.id,
                action: { in: ['ANNUAL_PLAN_REVIEW', 'ANNUAL_PLAN_SUBMIT', 'ANNUAL_PLAN_APPROVE', 'ANNUAL_PLAN_REQUEST_CHANGES', 'ANNUAL_PLAN_APPLY', 'ANNUAL_PLAN_IMPORT'] },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true, action: true, createdAt: true, newValue: true, user: { select: { id: true, firstName: true, lastName: true } } },
        });
        return logs.map(l => {
            const v = (l.newValue ?? {}) as { revision?: number; note?: string | null };
            return {
                id: l.id, action: l.action, at: l.createdAt,
                revision: typeof v.revision === 'number' ? v.revision : null,
                note: typeof v.note === 'string' && v.note ? v.note : null,
                by: l.user ? { id: l.user.id, name: `${l.user.firstName ?? ''} ${l.user.lastName ?? ''}`.trim() || '—' } : null,
            };
        });
    }

    // ─── Taslak satırlarını güncelle (iyimser eşzamanlılık) ──────────────────
    async saveDraftItems(year: number, userId: string, permissions: string[], dto: SaveDraftItemsDto, requestedScope: { scope?: any; directorateId?: string[] }) {
        await this.assertYearOpen(year);
        await this.resolveAndAssertControlsInScope(userId, permissions, requestedScope, dto.items.map(i => i.controlId), year);
        const draft = await this.getOrCreateDraft(year, userId);
        // 2026-12: incelemede / onay bekleyen / onaylı plan kalem kaydıyla sessizce taslağa dönmez (bulk ile aynı kural).
        this.assertDraftEditable(draft);

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision },
                data: this.draftMutationData(userId),
            });
            if (claim.count === 0) {
                throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            }
            await this.upsertItems(tx, draft.id, dto.items);
            await tx.auditLog.create({
                data: { userId, action: 'ANNUAL_PLAN_DRAFT_SAVE', entityType: 'AnnualPlanDraft', entityId: draft.id,
                    newValue: { year, revision: dto.expectedRevision + 1, controlIds: dto.items.map(item => item.controlId) } },
            });
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id }, include: { items: true } });
        });
    }

    /**
     * Taslak satırını KISMİ günceller — Kapsam-Takvim sekmesi yalnızca
     * frequency/referenceMonth/controlDate gönderir, Kontrolcü Atamaları
     * sekmesi yalnızca assigneeId/secondControllerId gönderir (madde 4/6: aynı
     * PATCH uç noktası, iki sekme). Bir alan `undefined` gelirse (bu istekte
     * dokunulmadıysa) satırın MEVCUT değeri korunur — aksi halde bir sekmenin
     * kaydı diğer sekmenin daha önce kaydettiği alanları sessizce sıfırlardı.
     */
    /** Planlama kodu (ONCELIK/DERINLIK) en güncel yıl parametre setinde var mı — yoksa okunur 400. */
    private async assertPlanningCode(tx: any, group: string, code: string) {
        if (!tx.planningParameter?.findFirst) return;
        const anySet = await tx.planningParameter.count({ where: { group } });
        if (!anySet) return; // parametre seti henüz tanımlanmamış kurulum — kod serbest
        const p = await tx.planningParameter.findFirst({ where: { group, code } });
        if (!p) throw new BadRequestException(`Geçersiz planlama değeri: ${group} “${code}” parametrelerde tanımlı değil`);
    }

    /** Import servisinin (aynı transaction içinde) taslak kalemi yazması için — aynı kurallar. */
    async upsertDraftItemsInTx(tx: any, draftId: string, items: AnnualPlanDraftItemPatchDto[]) {
        return this.upsertItems(tx, draftId, items);
    }

    draftMutation(userId: string) {
        return this.draftMutationData(userId);
    }

    private async upsertItems(tx: any, draftId: string, items: AnnualPlanDraftItemPatchDto[]) {
        for (const item of items) {
            const existing = await tx.annualPlanDraftItem.findUnique({
                where: { draftId_controlId: { draftId, controlId: item.controlId } },
            });

            const frequency = item.frequency !== undefined ? item.frequency : existing?.frequency ?? undefined;
            const referenceMonth = item.referenceMonth !== undefined ? item.referenceMonth : existing?.referenceMonth ?? null;
            // Periyodik sıklıklarda selectedMonths istemciden güvenilmez — referenceMonth
            // varsa backend kendi hesaplar (madde 21). referenceMonth de selectedMonths de
            // bu istekte değişmediyse mevcut selectedMonths korunur (AD_HOC dahil).
            const scheduleTouched = item.frequency !== undefined || item.referenceMonth !== undefined || item.selectedMonths !== undefined;
            // Periyodik sıklıkta aylar sıklık + referans aydan türetilir; referans ayı yoksa sabit
            // test takvimi (kontrolün eski selectedMonths'u kopyalanmaz — scopeMonthsFor).
            const selectedMonths = !scheduleTouched
                ? (frequency ? scopeMonthsFor(frequency, referenceMonth, existing?.selectedMonths ?? []) : (existing?.selectedMonths ?? []))
                : (frequency ? scopeMonthsFor(frequency, referenceMonth, item.selectedMonths ?? []) : (item.selectedMonths ?? []));
            const controlDate = item.controlDate !== undefined ? new Date(item.controlDate) : (scheduleTouched ? null : existing?.controlDate ?? null);
            const reason = item.reason !== undefined ? item.reason : existing?.reason ?? null;

            const assigneeId = item.assigneeId !== undefined ? (item.assigneeId || null) : (existing?.assigneeId ?? null);
            const secondControllerId = item.secondControllerId !== undefined ? (item.secondControllerId || null) : (existing?.secondControllerId ?? null);
            if (item.assigneeId !== undefined || item.secondControllerId !== undefined) {
                await this.controlScopeService.validateAssignment(tx, assigneeId, secondControllerId, [item.controlId]);
            }

            // BTİK yıla özel planlama değerleri — gönderilmeyen alan korunur, null gönderilen temizlenir.
            const planning: Record<string, unknown> = {};
            for (const f of PLANNING_ITEM_FIELDS) {
                const v = (item as any)[f];
                if (v === undefined) continue;
                planning[f] = (f === 'plannedStartDate' || f === 'plannedEndDate') && v !== null ? new Date(v) : v;
            }
            if (planning.priorityCode) await this.assertPlanningCode(tx, 'ONCELIK', planning.priorityCode as string);
            if (planning.technicalDepth != null) await this.assertPlanningCode(tx, 'DERINLIK', String(planning.technicalDepth));
            if (item.monthAssignments !== undefined) {
                const months = new Set(item.monthAssignments.map(row => row.month));
                if (months.size !== item.monthAssignments.length) throw new BadRequestException('Aynı ay için tek kontrolcü çifti tanımlanabilir.');
                for (const row of item.monthAssignments) {
                    await this.controlScopeService.validateAssignment(tx, row.assigneeId, row.secondControllerId, [item.controlId]);
                }
                planning.monthAssignments = [...item.monthAssignments].sort((left, right) => left.month - right.month);
            }
            const start = (planning.plannedStartDate ?? existing?.plannedStartDate ?? null) as Date | null;
            const end = (planning.plannedEndDate ?? existing?.plannedEndDate ?? null) as Date | null;
            if (start && end && start > end) throw new BadRequestException('Planlanan başlangıç tarihi bitiş tarihinden sonra olamaz');

            const retrospectiveReason = item.retrospectiveReason === undefined
                ? existing?.retrospectiveReason : item.retrospectiveReason?.trim() ?? null;
            if (retrospectiveReason != null && retrospectiveReason.length < 10) {
                throw new BadRequestException('Geçmiş dönem planlaması için en az 10 karakterlik gerekçe yazın.');
            }

            await tx.annualPlanDraftItem.upsert({
                where: { draftId_controlId: { draftId, controlId: item.controlId } },
                create: {
                    draftId, controlId: item.controlId, inScope: item.inScope,
                    frequency, referenceMonth, selectedMonths, controlDate, reason,
                    assigneeId, secondControllerId, retrospectiveReason, ...planning,
                },
                update: {
                    appliedAt: null, inScope: item.inScope, frequency, referenceMonth, selectedMonths, controlDate, reason,
                    assigneeId, secondControllerId, retrospectiveReason, ...planning,
                },
            });
        }
        if (tx.annualPlanDraftOccurrence) {
            await syncDraftOccurrences(tx, draftId, items.map(item => item.controlId));
        }
    }

    // ─── Toplu taslak işlemi (Madde 14) — ADD/REMOVE kapsam, ASSIGN atama ────
    async bulkDraftAction(year: number, userId: string, permissions: string[], dto: BulkDraftActionDto, requestedScope: { scope?: any; directorateId?: string[] }) {
        await this.assertYearOpen(year);
        await this.resolveAndAssertControlsInScope(userId, permissions, requestedScope, dto.controlIds, year);
        const draft = await this.getOrCreateDraft(year, userId);
        this.assertDraftEditable(draft);
        const controls = await this.prisma.control.findMany({ where: { id: { in: dto.controlIds }, deletedAt: null } });

        if (dto.action === 'ASSIGN') {
            return this.bulkAssign(year, userId, draft, controls, dto);
        }

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision },
                data: this.draftMutationData(userId),
            });
            if (claim.count === 0) {
                throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            }
            const items: AnnualPlanDraftItemPatchDto[] = controls.map(c => ({
                controlId: c.id,
                inScope: dto.action === 'ADD',
                frequency: dto.frequency ?? (c.frequency),
                selectedMonths: dto.selectedMonths ?? c.selectedMonths,
            }));
            await this.upsertItems(tx, draft.id, items);
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id }, include: { items: true } });
        });
    }

    /** ASSIGN dalı — aynı-kişi-iki-alana çakışmasını topluca reddeder, dryRun'da
     * önizleme (willOverwrite/willSet) döner, onlyMissing yalnızca eksik atamalı
     * satırları etkiler (Madde 11). */
    private async bulkAssign(year: number, userId: string, draft: { id: string; revision: number }, controls: { id: string }[], dto: BulkDraftActionDto) {
        if (dto.assigneeId && dto.secondControllerId && dto.assigneeId === dto.secondControllerId) {
            throw new BadRequestException('Aynı kişi hem atanan kontrolcü hem ikinci kontrolcü olarak toplu atanamaz.');
        }
        const assigneeId = dto.assigneeId !== undefined ? (dto.assigneeId || null) : undefined;
        const secondControllerId = dto.secondControllerId !== undefined ? (dto.secondControllerId || null) : undefined;
        if (assigneeId !== undefined || secondControllerId !== undefined) {
            await this.controlScopeService.validateAssignment(this.prisma, assigneeId ?? null, secondControllerId ?? null, controls.map(c => c.id));
        }

        const controlIds = controls.map(c => c.id);
        const draftItems = await this.prisma.annualPlanDraftItem.findMany({ where: { draftId: draft.id, controlId: { in: controlIds } } });
        const draftByControl = new Map(draftItems.map(i => [i.controlId, i]));
        const realScopes = await this.prisma.controlYearScope.findMany({ where: { controlId: { in: controlIds }, year, status: 'ACTIVE' } });
        const realScopeByControl = new Map(realScopes.map(s => [s.controlId, s]));

        const willOverwrite: { controlId: string; from: { assigneeId: string | null; secondControllerId: string | null } }[] = [];
        const willSet: string[] = [];
        for (const controlId of controlIds) {
            const draftItem = draftByControl.get(controlId);
            const realScope = realScopeByControl.get(controlId);
            const currentAssignee = draftItem?.assigneeId ?? realScope?.assigneeId ?? null;
            const currentSecond = draftItem?.secondControllerId ?? realScope?.secondControllerId ?? null;
            // Eksiklik yalnızca istekte hedeflenen rol için değerlendirilir.
            const changesAssignee = assigneeId !== undefined && (!dto.onlyMissing || !currentAssignee);
            const changesSecond = secondControllerId !== undefined && (!dto.onlyMissing || !currentSecond);
            if (!changesAssignee && !changesSecond) continue;
            const hasExisting = (changesAssignee && !!currentAssignee) || (changesSecond && !!currentSecond);
            if (hasExisting) willOverwrite.push({ controlId, from: { assigneeId: currentAssignee, secondControllerId: currentSecond } });
            else willSet.push(controlId);
        }

        if (dto.dryRun) {
            return { willOverwrite, willSet, totalAffected: willOverwrite.length + willSet.length };
        }

        const targetControlIds = new Set([...willOverwrite.map(w => w.controlId), ...willSet]);
        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision },
                data: this.draftMutationData(userId),
            });
            if (claim.count === 0) {
                throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            }
            const items: AnnualPlanDraftItemPatchDto[] = controls.filter(c => targetControlIds.has(c.id)).map(c => {
                const draftItem = draftByControl.get(c.id);
                const realScope = realScopeByControl.get(c.id);
                return {
                    controlId: c.id,
                    inScope: draftItem ? draftItem.inScope : !!realScope,
                    assigneeId: assigneeId !== undefined && (!dto.onlyMissing || !(draftItem?.assigneeId ?? realScope?.assigneeId))
                        ? assigneeId ?? '' : draftItem?.assigneeId ?? realScope?.assigneeId ?? '',
                    secondControllerId: secondControllerId !== undefined && (!dto.onlyMissing || !(draftItem?.secondControllerId ?? realScope?.secondControllerId))
                        ? secondControllerId ?? '' : draftItem?.secondControllerId ?? realScope?.secondControllerId ?? '',
                };
            });
            await this.upsertItems(tx, draft.id, items);
            await tx.auditLog.create({
                data: {
                    userId, action: 'ANNUAL_PLAN_BULK_ASSIGN', entityType: 'AnnualPlanDraft', entityId: draft.id,
                    newValue: { year, assigneeId, secondControllerId, affectedCount: items.length },
                },
            });
            const fullDraft = await tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id }, include: { items: true } });
            // `items` burada TÜM taslağın satırları (draft'ın tamamı) — bu toplu
            // işlemden GERÇEKTEN etkilenen kontrol sayısı `affectedCount`'tur.
            // Frontend "N kontrole atama uygulandı" mesajında bunu kullanmalı,
            // `items.length`'i değil (aksi halde her zaman taslağın toplam
            // satır sayısı gösterilirdi).
            return { ...fullDraft, affectedCount: items.length };
        });
    }

    // ─── Önceki yıldan taslağa tohumla (yalnızca eksikleri doldurur — mevcut
    // taslak satırlarının üzerine YAZMAZ; Madde 14 "ekleme ile değiştirme farkı"). ──
    /**
     * "Önceki Yıldan Kopyala" — üç bağımsız anahtar (madde 18):
     * - copyScope (vars. açık): kaynak yılın kapsamındaki kontrolleri bu yılın
     *   taslağına ekler (inScope=true). Bu kapalıysa hiçbir şey yapılmaz.
     * - copyCalendar (vars. açık): frequency/referenceMonth/selectedMonths/
     *   controlDate kaynak scope'tan kopyalanır; kapalıysa kontrolün kendi
     *   varsayılan frekansı kullanılır (referenceMonth/controlDate boş kalır).
     * - copyAssignments (vars. KAPALI): assigneeId/secondControllerId de
     *   kopyalanır — ama her kullanıcı `validateAssignment` ile yeniden
     *   doğrulanır; pasif/geçersizse o alan SESSİZCE düşürülür (hata vermez).
     */
    async copyFromYear(
        year: number, fromYear: number, userId: string, permissions: string[],
        requestedScope: { scope?: any; directorateId?: string[] },
        options: { copyScope?: boolean; copyCalendar?: boolean; copyAssignments?: boolean } = {},
    ) {
        const copyScope = options.copyScope ?? true;
        const copyCalendar = options.copyCalendar ?? true;
        const copyAssignments = options.copyAssignments ?? false;

        if (!copyScope) {
            const draft = await this.getOrCreateDraft(year, userId);
            return { draft: { ...draft, items: [] }, seeded: 0, skippedAlreadyInDraft: 0, assignmentsDroppedInactive: 0 };
        }

        const resolved = await this.scopeService.resolveScope(userId, permissions, requestedScope);
        const scopeWhere: any = { year: fromYear, status: 'ACTIVE' };
        if (resolved.appliedScope === 'UNIT') scopeWhere.control = { directorateId: { in: resolved.directorateIds! } };

        const sourceScopes = await this.prisma.controlYearScope.findMany({ where: scopeWhere, include: { control: true } });
        const draft = await this.getOrCreateDraft(year, userId);
        this.assertDraftEditable(draft);
        const existingItems = await this.prisma.annualPlanDraftItem.findMany({ where: { draftId: draft.id }, select: { controlId: true } });
        const alreadyTouched = new Set(existingItems.map(i => i.controlId));

        const toSeed = sourceScopes.filter(s => !alreadyTouched.has(s.controlId) && s.control.status === 'ACTIVE');

        let assignmentsDroppedInactive = 0;
        const result = await this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: draft.revision },
                data: this.draftMutationData(userId),
            });
            if (claim.count === 0) {
                throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            }
            const items: AnnualPlanDraftItemPatchDto[] = [];
            for (const s of toSeed) {
                const item: AnnualPlanDraftItemPatchDto = {
                    controlId: s.controlId, inScope: true,
                    reason: `${fromYear} yılından kopyalandı`,
                };
                if (copyCalendar) {
                    item.frequency = s.frequency;
                    item.referenceMonth = s.referenceMonth ?? undefined;
                    item.selectedMonths = s.selectedMonths;
                    item.controlDate = s.controlDate ? s.controlDate.toISOString() : undefined;
                } else {
                    item.frequency = s.control.frequency;
                }
                if (copyAssignments) {
                    let assigneeId = s.assigneeId ?? undefined;
                    let secondControllerId = s.secondControllerId ?? undefined;
                    if (assigneeId) {
                        const u = await tx.user.findUnique({ where: { id: assigneeId }, select: { isActive: true } });
                        if (!u?.isActive) { assigneeId = undefined; assignmentsDroppedInactive++; }
                    }
                    if (secondControllerId) {
                        const u = await tx.user.findUnique({ where: { id: secondControllerId }, select: { isActive: true } });
                        if (!u?.isActive) { secondControllerId = undefined; assignmentsDroppedInactive++; }
                    }
                    if (assigneeId) item.assigneeId = assigneeId;
                    if (secondControllerId) item.secondControllerId = secondControllerId;
                }
                items.push(item);
            }
            await this.upsertItems(tx, draft.id, items);
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id }, include: { items: true } });
        });

        return {
            draft: result,
            seeded: toSeed.length,
            skippedAlreadyInDraft: sourceScopes.length - toSeed.length,
            assignmentsDroppedInactive,
        };
    }

    // ─── Taslağı gerçek duruma sıfırla ("Değişiklikleri Geri Al") ────────────
    /**
     * Spec 5.4 — "Yıllık BT İç Kontrol Planını Üret": seçili yılın envanterindeki aktif kontrolleri
     * yıllık planlama katmanına (taslak kalemi + dönem kimlikleri) alır. TEST OLUŞTURMAZ.
     * İdempotent: taslakta kalemi ya da yılda aktif dönem kaydı olan kontrol atlanır (mevcut
     * planlama korunur, uygulanmış kalem yeniden "bekleyen" yapılmaz). Kontrolcüler önceki
     * yılın aktif dönem kaydından, yoksa kontrolün kendi atamasından gelir; uygun değilse boş kalır.
     */
    async generateFromInventory(year: number, userId: string, permissions: string[], requestedScope: { scope?: any; directorateId?: string[] }) {
        await this.assertYearOpen(year);
        const draft = await this.getOrCreateDraft(year, userId);
        this.assertDraftEditable(draft);
        const resolved = await this.scopeService.resolveScope(userId, permissions, requestedScope);
        const scopeWhere: Prisma.ControlWhereInput = resolved.appliedScope === 'UNIT' ? { directorateId: { in: resolved.directorateIds! } }
            : resolved.appliedScope === 'MINE' ? { ownerId: userId } : {};
        const inventory = await this.prisma.control.findMany({
            where: { deletedAt: null, status: 'ACTIVE', inventoryYears: { some: { year } }, ...scopeWhere },
            select: {
                id: true, testPerformerId: true, secondControllerId: true,
                annualPlanDraftItems: { where: { draftId: draft.id }, select: { id: true } },
                yearScopes: { where: { year: { in: [year, year - 1] }, status: 'ACTIVE' }, select: { year: true, assigneeId: true, secondControllerId: true } },
            },
            orderBy: { controlId: 'asc' },
        });
        const pending = inventory.filter(c => c.annualPlanDraftItems.length === 0 && !c.yearScopes.some(s => s.year === year));
        const result = { created: 0, alreadyPlanned: inventory.length - pending.length, withAssignments: 0, year };
        if (pending.length === 0) return result;

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({ where: { id: draft.id, revision: draft.revision }, data: this.draftMutationData(userId) });
            if (claim.count === 0) throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            const items: AnnualPlanDraftItemPatchDto[] = [];
            for (const control of pending) {
                const previous = control.yearScopes.find(s => s.year === year - 1);
                let assigneeId = previous?.assigneeId ?? control.testPerformerId ?? null;
                let secondControllerId = previous?.secondControllerId ?? control.secondControllerId ?? null;
                if (assigneeId && assigneeId === secondControllerId) secondControllerId = null;
                try { await this.controlScopeService.validateAssignment(tx, assigneeId, null, [control.id]); } catch { assigneeId = null; }
                try { await this.controlScopeService.validateAssignment(tx, null, secondControllerId, [control.id]); } catch { secondControllerId = null; }
                if (assigneeId || secondControllerId) result.withAssignments++;
                items.push({ controlId: control.id, inScope: true, ...(assigneeId && { assigneeId }), ...(secondControllerId && { secondControllerId }) });
            }
            await this.upsertItems(tx, draft.id, items);
            result.created = items.length;
            await tx.auditLog.create({
                data: {
                    userId, action: 'ANNUAL_PLAN_GENERATE_FROM_INVENTORY', entityType: 'AnnualPlanDraft', entityId: draft.id,
                    newValue: { year, revision: draft.revision + 1, created: result.created, alreadyPlanned: result.alreadyPlanned, controlIds: items.map(i => i.controlId) },
                },
            });
            return result;
        });
    }

    async discardDraft(year: number, userId: string) {
        await this.assertYearOpen(year);
        const draft = await this.getOrCreateDraft(year, userId);
        this.assertDraftEditable(draft);
        return this.prisma.$transaction(async (tx) => {
            await tx.annualPlanDraftItem.deleteMany({ where: { draftId: draft.id } });
            return tx.annualPlanDraft.update({ where: { id: draft.id }, data: this.draftMutationData(userId) });
        });
    }

    /**
     * Kapsam tablosu yıl sütunları (kullanıcı kararı 2026-11): bir kontrolü 2027/2028 gibi başka bir yılın
     * kapsamına sayfa yılı değişmeden almak için, sayfadaki kontrollerin her yıldaki ETKİN kapsam durumu
     * (taslak satırı varsa o, yoksa gerçek ACTIVE kapsam) ve her yılın taslak revizyonu/durumu döner.
     * Taslak burada OLUŞTURULMAZ (salt okuma); taslağı olmayan yıl revision 0 / OPEN sayılır.
     */
    async getScopeMatrix(userId: string, permissions: string[], query: { scope?: any; directorateId?: string[]; years: number[]; controlIds: string[] }) {
        const years = [...new Set(query.years.map(Number))].sort((a, b) => a - b);
        const resolved = await this.scopeService.resolveScope(userId, permissions, { scope: query.scope, directorateId: query.directorateId });
        const rbacWhere: any = { deletedAt: null, id: { in: query.controlIds } };
        if (resolved.appliedScope === 'UNIT') rbacWhere.directorateId = { in: resolved.directorateIds! };
        else if (resolved.appliedScope === 'MINE') {
            rbacWhere.OR = [{ ownerId: userId }, { yearScopes: { some: { year: { in: years }, OR: [{ assigneeId: userId }, { secondControllerId: userId }] } } }];
        }
        const controls = await this.prisma.control.findMany({ where: rbacWhere, select: { id: true } });
        const ids = controls.map(c => c.id);
        const [drafts, scopes] = await Promise.all([
            this.prisma.annualPlanDraft.findMany({ where: { year: { in: years } }, include: { items: { where: { controlId: { in: ids } }, select: { controlId: true, inScope: true } } } }),
            this.prisma.controlYearScope.findMany({ where: { year: { in: years }, controlId: { in: ids }, status: 'ACTIVE' }, select: { controlId: true, year: true } }),
        ]);
        const draftByYear = new Map(drafts.map(d => [d.year, d]));
        const real = new Set(scopes.map(s => `${s.year}:${s.controlId}`));
        const cells: Record<string, Record<number, { inScope: boolean; pendingAction: 'ADD' | 'REMOVE' | 'NONE' }>> = {};
        for (const id of ids) {
            cells[id] = {};
            for (const y of years) {
                const item = draftByYear.get(y)?.items.find(i => i.controlId === id);
                const isReal = real.has(`${y}:${id}`);
                const inScope = item ? item.inScope : isReal;
                cells[id][y] = { inScope, pendingAction: item && item.inScope !== isReal ? (item.inScope ? 'ADD' : 'REMOVE') : 'NONE' };
            }
        }
        return {
            years: years.map(y => {
                const d = draftByYear.get(y);
                const status = d?.status ?? 'OPEN';
                return { year: y, draftRevision: d?.revision ?? 0, draftStatus: status, editable: status !== 'PENDING_APPROVAL' && status !== 'APPROVED' };
            }),
            cells,
        };
    }

    /** RBAC-scoped bağlam: hem Kapsam-Takvim hem Kontrolcü-Atamaları sekmesi
     * BUNU çağırır — iki ayrı hesap yazılmaz. */
    private async loadWorkspaceContext(year: number, userId: string, permissions: string[], scopeQuery: { scope?: any; directorateId?: string[] }) {
        const resolved = await this.scopeService.resolveScope(userId, permissions, scopeQuery);
        const scopeOptions = await this.scopeService.getScopeOptions(userId, permissions);

        const rbacWhere: any = { deletedAt: null };
        if (resolved.appliedScope === 'UNIT') rbacWhere.directorateId = { in: resolved.directorateIds! };
        else if (resolved.appliedScope === 'MINE') {
            rbacWhere.OR = [{ ownerId: userId }, { yearScopes: { some: { year, OR: [{ assigneeId: userId }, { secondControllerId: userId }] } } }];
        }

        const draft = await this.getOrCreateDraft(year, userId);
        const draftItems = await this.prisma.annualPlanDraftItem.findMany({ where: { draftId: draft.id } });
        const draftByControl = new Map(draftItems.map(i => [i.controlId, i]));

        const allControls = await this.prisma.control.findMany({
            where: rbacWhere,
            select: {
                id: true, controlId: true, name: true, description: true, frequency: true,
                selectedMonths: true, controlDate: true, directorateId: true, ownerId: true,
                directorateRel: { select: { id: true, name: true } },
            },
        });

        const realScopesThisYear = await this.prisma.controlYearScope.findMany({
            where: { year, controlId: { in: allControls.map(c => c.id) }, status: 'ACTIVE' },
        });
        // Kapsamda zaten görevi olan dönemler: plan ekranı geçmiş dönemleri yalnız görevi varsa sayar.
        const scopeTasks = realScopesThisYear.length ? await this.prisma.controlTest.findMany({
            where: { scopeId: { in: realScopesThisYear.map(s => s.id) }, deletedAt: null, status: { notIn: ['IPTAL', 'KAPSAM_DISI'] }, periodKey: { not: null } },
            select: { scopeId: true, periodKey: true },
        }) : [];
        const keysByScope = new Map<string, string[]>();
        for (const t of scopeTasks) keysByScope.set(t.scopeId!, [...(keysByScope.get(t.scopeId!) ?? []), t.periodKey!]);
        const realScopeByControl = new Map(realScopesThisYear.map(s => [s.controlId, { ...s, taskPeriodKeys: keysByScope.get(s.id) ?? [] }]));

        return { resolved, scopeOptions, draft, allControls, draftByControl, realScopeByControl };
    }

    /** Kontrol × yıl için TEK etkin-satır hesabı — Kapsam-Takvim tablosu,
     * Kontrolcü-Atamaları tablosu ve iş yükü KPI'ları hepsi bundan türer. */
    private buildEffectiveRows(
        allControls: { id: string; controlId: string; name: string; description: string; frequency: ControlFrequency; selectedMonths: string[]; controlDate: Date | null; directorateId: string | null; ownerId: string; directorateRel: { id: string; name: string } | null }[],
        draftByControl: Map<string, any>, realScopeByControl: Map<string, any>, year: number,
    ) {
        return allControls.map(c => {
            const draftItem = draftByControl.get(c.id);
            const realScope = realScopeByControl.get(c.id);
            const inScope = draftItem ? draftItem.inScope : !!realScope;
            const effFrequency = (draftItem?.frequency ?? realScope?.frequency ?? c.frequency) as ControlFrequency;
            const effReferenceMonth = draftItem?.referenceMonth ?? realScope?.referenceMonth ?? null;
            // Görüntülenen aylar da üretilecek dönemlerle aynı kaynaktan (eski kontrol ayları değil).
            const effMonths = scopeMonthsFor(effFrequency, effReferenceMonth, draftItem?.selectedMonths ?? realScope?.selectedMonths ?? c.selectedMonths);
            const effControlDate = draftItem?.controlDate ?? realScope?.controlDate ?? c.controlDate;
            const effAssigneeId = draftItem?.assigneeId ?? realScope?.assigneeId ?? null;
            const effSecondControllerId = draftItem?.secondControllerId ?? realScope?.secondControllerId ?? null;
            const isAdHoc = effFrequency === 'AD_HOC';
            const missingSchedule = isAdHoc && inScope && !effControlDate && effMonths.length === 0;
            // Periyodik kontroller için iki kontrolcü atanır.
            const assignmentRequired = inScope && !isAdHoc;
            const assignmentComplete = !assignmentRequired || (!!effAssigneeId && !!effSecondControllerId);
            const changed = !!draftItem && (
                !!draftItem.retrospectiveReason ||
                draftItem.inScope !== !!realScope ||
                (realScope && draftItem.frequency && draftItem.frequency !== realScope.frequency) ||
                (realScope && draftItem.referenceMonth != null && draftItem.referenceMonth !== realScope.referenceMonth) ||
                (realScope && effAssigneeId !== realScope.assigneeId) ||
                (realScope && effSecondControllerId !== realScope.secondControllerId) ||
                (realScope && draftItem.inScope && Object.keys(this.planningDiff(draftItem, realScope)).length > 0)
            );
            const existingPeriodKeys: string[] = realScope?.taskPeriodKeys ?? [];
            const plannedTestCount = inScope && !isAdHoc
                ? countablePeriods({ frequency: effFrequency, selectedMonths: effMonths, controlDate: effControlDate, referenceMonth: effReferenceMonth, existingPeriodKeys }, year, new Date()).length
                : (inScope && isAdHoc ? 1 : 0);
            return {
                controlId: c.id, controlCode: c.controlId, name: c.name, description: c.description,
                directorateName: c.directorateRel?.name ?? null, frequency: c.frequency,
                directorateId: c.directorateId, ownerId: c.ownerId,
                inScope, effectiveFrequency: effFrequency, effectiveReferenceMonth: effReferenceMonth,
                effectiveSelectedMonths: effMonths, effectiveControlDate: effControlDate,
                assigneeId: effAssigneeId, secondControllerId: effSecondControllerId,
                assignmentComplete, plannedTestCount, existingPeriodKeys,
                isAdHoc, missingSchedule, changedInDraft: !!changed,
                pendingAction: draftItem ? (draftItem.inScope === !!realScope ? (changed ? 'MODIFY' : 'NONE') : (draftItem.inScope ? 'ADD' : 'REMOVE')) : 'NONE',
            };
        });
    }

    // ─── Workspace: kontrol × yıl matrisi + KPI'lar (Kapsam ve Takvim sekmesi) ──
    async getWorkspace(year: number, userId: string, permissions: string[], query: AnnualPlanWorkspaceQueryDto) {
        const { resolved, scopeOptions, draft, allControls, draftByControl, realScopeByControl } =
            await this.loadWorkspaceContext(year, userId, permissions, { scope: query.scope, directorateId: query.directorateId });

        // İş yükü KPI/grafiği yalnızca görüntülenen sayfaya/filtreye göre değil,
        // taslağın tamamına göre hesaplanır (Madde 11-12).
        const effectiveRows = this.buildEffectiveRows(allControls, draftByControl, realScopeByControl, year);
        const workloadRows: WorkloadRow[] = effectiveRows.filter(r => r.inScope).map(r => ({
            controlId: r.controlId, frequency: r.effectiveFrequency, selectedMonths: r.effectiveSelectedMonths, referenceMonth: r.effectiveReferenceMonth, controlDate: r.effectiveControlDate,
            existingPeriodKeys: r.existingPeriodKeys,
        }));
        const workload = computeWorkload(workloadRows, year, new Date());
        const changedCount = effectiveRows.filter(r => r.changedInDraft).length;

        // ── YUMUŞAK (tablo görünümü) filtreler — yalnızca `rows`u daraltır,
        // KPI/workload zaten yukarıda tüm yetkili kümeden hesaplandı. ─────────
        let rows = effectiveRows;
        if (query.search) {
            const q = query.search.trim().toLocaleLowerCase('tr-TR');
            rows = rows.filter(r => r.controlCode.toLocaleLowerCase('tr-TR').includes(q)
                || r.name.toLocaleLowerCase('tr-TR').includes(q)
                || r.description.toLocaleLowerCase('tr-TR').includes(q)
                || r.directorateName?.toLocaleLowerCase('tr-TR').includes(q));
        }
        if (query.ownerId) rows = rows.filter(r => r.ownerId === query.ownerId);
        if (query.frequency) rows = rows.filter(r => r.frequency === query.frequency);
        if (query.scopeFilter === 'IN_SCOPE') rows = rows.filter(r => r.inScope);
        if (query.scopeFilter === 'OUT_OF_SCOPE') rows = rows.filter(r => !r.inScope);
        if (query.missingSchedule) rows = rows.filter(r => r.missingSchedule);
        if (query.changedInDraft) rows = rows.filter(r => r.changedInDraft);
        if (query.assignmentIncomplete) rows = rows.filter(r => !r.assignmentComplete);

        const totalCount = rows.length;
        const page = query.page ?? 1;
        const pageSize = query.pageSize ?? 25;
        const pageRows = query.allMatching ? rows : rows.slice((page - 1) * pageSize, page * pageSize);

        // Sayfadaki satırlar için önceki/sonraki yıl kapsam durumu (yalnızca
        // görünen sayfa — bu iki sütun yalnızca gösterim amaçlı, KPI'ya girmez).
        const pageControlIds = pageRows.map(r => r.controlId);
        const adjacentScopes = await this.prisma.controlYearScope.findMany({
            where: { controlId: { in: pageControlIds }, year: { in: [year - 1, year + 1] }, status: 'ACTIVE' },
            select: { controlId: true, year: true },
        });
        const prevSet = new Set(adjacentScopes.filter(s => s.year === year - 1).map(s => s.controlId));
        const nextSet = new Set(adjacentScopes.filter(s => s.year === year + 1).map(s => s.controlId));

        return {
            year, draftId: draft.id, draftRevision: draft.revision, draftStatus: draft.status,
            draftUpdatedAt: draft.updatedAt, draftLastAppliedAt: draft.lastAppliedAt,
            submittedAt: draft.submittedAt, submittedById: draft.submittedById,
            approvedAt: draft.approvedAt, approvedById: draft.approvedById,
            approvedRevision: draft.approvedRevision, decisionNote: draft.decisionNote,
            pendingApproval: await this.pendingApprovalInfo(draft),
            // Arayüz yetenekleri approve() kurallarıyla aynı: gönderen kendi planını onaylayamaz.
            capabilities: {
                canApprove: draft.status === 'PENDING_APPROVAL' && draft.submittedById !== userId,
                canRequestChanges: draft.status === 'PENDING_APPROVAL' || draft.status === 'APPROVED' || draft.status === 'IN_REVIEW',
            },
            scope: { applied: resolved.appliedScope, directorateIds: resolved.directorateIds, options: scopeOptions },
            workload, changedCount,
            page, pageSize, totalCount,
            data: pageRows.map(r => ({
                ...r,
                prevYearScoped: prevSet.has(r.controlId),
                nextYearScoped: nextSet.has(r.controlId),
            })),
        };
    }

    // ─── Kontrolcü Atamaları sekmesi: yalnızca taslak kapsamındaki kontroller ──
    async getAssignmentsView(year: number, userId: string, permissions: string[], query: AnnualPlanWorkspaceQueryDto) {
        const { draft, allControls, draftByControl, realScopeByControl } =
            await this.loadWorkspaceContext(year, userId, permissions, { scope: query.scope, directorateId: query.directorateId });

        let rows = this.buildEffectiveRows(allControls, draftByControl, realScopeByControl, year).filter(r => r.inScope);

        if (query.search) {
            const q = query.search.toLowerCase();
            rows = rows.filter(r => r.controlCode.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
        }
        if (query.frequency) rows = rows.filter(r => r.frequency === query.frequency);
        if (query.assignmentIncomplete) rows = rows.filter(r => !r.assignmentComplete);
        if (query.changedInDraft) rows = rows.filter(r => r.changedInDraft);

        const totalCount = rows.length;
        const page = query.page ?? 1;
        const pageSize = query.pageSize ?? 25;
        const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);

        return {
            year, draftId: draft.id, draftRevision: draft.revision, draftStatus: draft.status,
            page, pageSize, totalCount, data: pageRows,
        };
    }

    // ─── Seçilebilir kontrolcü listesi (Madde 10) ─────────────────────────────
    async getEligibleControllers(year: number, userId: string, permissions: string[], role: 'assignee' | 'secondController', controlId: string | undefined, scopeQuery: { scope?: any; directorateId?: string[] }) {
        const resolved = await this.scopeService.resolveScope(userId, permissions, scopeQuery);
        let directorateId: string | null = null;
        if (controlId) {
            const control = await this.prisma.control.findUnique({ where: { id: controlId }, select: { directorateId: true } });
            directorateId = control?.directorateId ?? null;
        }

        // Ortak uygunluk kuralı (rol adı listesi yok): aktif + işlem izni + kontrolün birimi
        // üzerinde kayıt kapsamı. Merkezi iç kontrol (AUDITOR) ve yönetici (RCM) izinleri ve
        // kurum geneli kapsamlarıyla her birimin listesinde görünür. Görüntüleyenin kapsamı
        // (resolved) listeyi daraltmaz: uygunluk ADAYIN kendi izni ve kapsamıdır.
        void resolved;
        const users = await this.prisma.user.findMany({
            where: { isActive: true },
            select: {
                id: true, firstName: true, lastName: true, email: true, isActive: true,
                role: { select: { permissions: true } },
                directorateMemberships: { select: { directorateId: true } },
            },
            orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        });
        const enforced = (this.accessScope?.isEnforced() ?? false) && !!controlId;
        const filtered = users.filter(u => controllerIneligibility(
            { isActive: u.isActive, permissions: u.role?.permissions, directorateIds: u.directorateMemberships.map(m => m.directorateId) },
            role, directorateId, enforced,
        ) === null);

        return { data: filtered.map(u => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email })), directorateId };
    }

    // ─── Kontrolcü bazlı iş yükü (Madde 12) ───────────────────────────────────
    async getWorkloadByAssignee(year: number, userId: string, permissions: string[], scopeQuery: { scope?: any; directorateId?: string[] }) {
        const { allControls, draftByControl, realScopeByControl } = await this.loadWorkspaceContext(year, userId, permissions, scopeQuery);
        const effectiveRows = this.buildEffectiveRows(allControls, draftByControl, realScopeByControl, year).filter(r => r.inScope);

        const rows: AssigneeWorkloadRow[] = effectiveRows.map(r => ({
            controlId: r.controlId, frequency: r.effectiveFrequency, selectedMonths: r.effectiveSelectedMonths, referenceMonth: r.effectiveReferenceMonth,
            controlDate: r.effectiveControlDate, assigneeId: r.assigneeId, secondControllerId: r.secondControllerId,
            existingPeriodKeys: r.existingPeriodKeys,
        }));
        const result = computeWorkloadByAssignee(rows, year, new Date());

        const userIds = [...new Set([...result.byAssignee.map(a => a.userId), ...result.bySecondController.map(a => a.userId)])];
        const users = userIds.length > 0
            ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } })
            : [];
        const nameById = new Map(users.map(u => [u.id, `${u.firstName} ${u.lastName}`]));

        return {
            byAssignee: result.byAssignee.map(a => ({ ...a, name: nameById.get(a.userId) ?? a.userId })),
            bySecondController: result.bySecondController.map(a => ({ ...a, name: nameById.get(a.userId) ?? a.userId })),
            unassignedControlCount: result.unassignedControlCount, unassignedTaskCount: result.unassignedTaskCount,
        };
    }

    // ─── Önizleme: taslak → gerçek fark (yazmaz) ─────────────────────────────
    async previewApply(year: number, userId: string, permissions: string[], controlIds?: string[]) {
        const draft = await this.getOrCreateDraft(year, userId);
        const items = await this.prisma.annualPlanDraftItem.findMany({
            where: { draftId: draft.id, appliedAt: null, ...(controlIds?.length && { controlId: { in: controlIds } }) },
        });
        if (items.length === 0) {
            return { toAdd: [], toRemove: [], toModify: [], conflicts: [], missingSchedule: [], assignmentBlocked: [], noUpcomingTasks: [], taskSummary: { toCreate: 0, toCancel: 0, protectedCount: 0, moved: 0 }, blocked: false };
        }

        const controls = (await this.prisma.control.findMany({
            where: { id: { in: items.map(i => i.controlId) }, deletedAt: null },
            include: { inventoryYears: { where: { year }, select: { definition: true } } },
        })).map(control => ({ ...control, ...(control.inventoryYears?.[0]?.definition as Partial<typeof control>) }));
        const controlById = new Map(controls.map(c => [c.id, c]));
        const realScopes = await this.prisma.controlYearScope.findMany({
            where: { controlId: { in: items.map(i => i.controlId) }, year },
        });
        const realScopeByControl = new Map(realScopes.map(s => [s.controlId, s]));

        const toAdd: any[] = [], toRemove: any[] = [], toModify: any[] = [], conflicts: any[] = [], missingSchedule: any[] = [], assignmentBlocked: any[] = [];
        // Uyarı (engel değil): kapsama alınan/değişen periyodik kontrolün bu yıl kalan dönemi yok →
        // kontrol kapsamda görünür ama görev oluşmaz (ör. Aralık'ta referans ayı Şubat olan 3 aylık kontrol).
        const noUpcomingTasks: { controlId: string; controlCode: string; name: string; frequency: string }[] = [];
        let taskToCreate = 0, taskToCancel = 0, taskProtected = 0, taskMoved = 0;

        for (const item of items) {
            const control = controlById.get(item.controlId);
            if (!control) continue;
            const realScope = realScopeByControl.get(item.controlId);
            const realActive = !!realScope && realScope.status === 'ACTIVE';
            const frequency = item.frequency ?? (realActive ? realScope.frequency : control.frequency);
            // Takvimde düzensiz aya taşıma: referans ayı bilinçli olarak boştur, gerçek kapsamın referansına düşülmez.
            const referenceMonth = item.frequency ? item.referenceMonth : (item.referenceMonth ?? realScope?.referenceMonth ?? null);
            const selectedMonths = referenceMonth != null && usesReferenceMonth(frequency)
                ? monthNumbersToLabels(computeMonthGroup(frequency, referenceMonth))
                : (item.frequency ? item.selectedMonths : realActive ? realScope.selectedMonths : control.selectedMonths);
            const effAssigneeId = item.assigneeId ?? realScope?.assigneeId ?? null;
            const effSecondControllerId = item.secondControllerId ?? realScope?.secondControllerId ?? null;
            const isPeriodic = frequency !== 'AD_HOC';
            const includePastPeriods = Boolean(item.retrospectiveReason);

            const controlDate = item.frequency ? item.controlDate : realScope?.controlDate ?? (control.controlDate ? new Date(control.controlDate) : null);
            if (item.inScope && frequency === 'AD_HOC' && !controlDate && selectedMonths.length === 0) {
                missingSchedule.push({ controlId: control.id, controlCode: control.controlId, name: control.name });
                continue; // Madde 16: eksik zorunlu takvim → apply bloklanır, taslak kaydı etkilenmez.
            }
            // Madde 10: periyodik kontrol için plan uygulama, atama tamamlanmadan bloklanır.
            if (item.inScope && isPeriodic && (!effAssigneeId || !effSecondControllerId)) {
                assignmentBlocked.push({ controlId: control.id, controlCode: control.controlId, name: control.name });
                continue;
            }

            const frequencyChanged = item.frequency && item.frequency !== realScope?.frequency;
            const referenceMonthChanged = (item.referenceMonth != null && item.referenceMonth !== realScope?.referenceMonth) || this.scheduleMonthsChanged(item, realScope);
            const assignmentChanged = realActive && (effAssigneeId !== (realScope.assigneeId ?? null) || effSecondControllerId !== (realScope.secondControllerId ?? null));
            const planningChanged = realActive ? this.planningDiff(item, realScope) : {};
            const scheduleChanged = frequencyChanged || referenceMonthChanged || assignmentChanged || includePastPeriods
                || 'plannedStartDate' in planningChanged || 'plannedEndDate' in planningChanged;

            if (item.inScope && !realActive) {
                // addScope ile AYNI geçmiş-dönem filtresi (computePeriodsForScope) —
                // aksi halde önizleme, yıl ortasında kapsama alınan bir kontrol için
                // gerçekte oluşmayacak geçmiş dönemleri de sayıp yanlış task sayısı gösterir.
                const computed = this.controlScopeService.computePeriodsForScope(frequency, year, selectedMonths, controlDate, includePastPeriods, referenceMonth);
                const periods = filterPeriodsByValidity(computed, item.plannedStartDate, item.plannedEndDate);
                toAdd.push({ controlId: control.id, controlCode: control.controlId, name: control.name, frequency, periodCount: periods.length, assigneeId: effAssigneeId, secondControllerId: effSecondControllerId });
                if (isPeriodic && periods.length === 0) noUpcomingTasks.push({ controlId: control.id, controlCode: control.controlId, name: control.name, frequency });
                taskToCreate += periods.length;
            } else if (!item.inScope && realActive) {
                const pending = await this.controlScopeService.getOngoingTasksRequiringDecision(realScope.id, [], this.prisma);
                if (pending.length > 0) {
                    conflicts.push({ controlId: control.id, controlCode: control.controlId, name: control.name, type: 'SCOPE_REMOVAL', reason: 'Devam eden task(lar) için karar gerekli', ongoingTasks: pending });
                    continue;
                }
                const pendingTaskCount = await this.prisma.controlTest.count({ where: { scopeId: realScope.id, status: 'BEKLIYOR' } });
                toRemove.push({ controlId: control.id, controlCode: control.controlId, name: control.name });
                taskToCancel += pendingTaskCount;
            } else if (item.inScope && realActive && !scheduleChanged && Object.keys(planningChanged).length > 0) {
                toModify.push({
                    controlId: control.id, controlCode: control.controlId, name: control.name, fromFrequency: realScope.frequency, toFrequency: frequency,
                    toCreate: 0, toCancel: 0, protectedCount: 0, assigneeChange: null, secondControllerChange: null,
                    planningChange: Object.keys(planningChanged),
                });
            } else if (item.inScope && realActive && scheduleChanged) {
                if (assignmentChanged) {
                    const liveAuto = await this.prisma.controlTest.findMany({
                        where: { scopeId: realScope.id, isAutoGenerated: true, status: { in: ['DEVAM_EDIYOR', 'TAMAMLANDI', 'GERI_GONDERILDI'] } },
                        select: { id: true, testNo: true, periodLabel: true, status: true, assigneeId: true, secondControllerId: true },
                    });
                    const needsDecision = liveAuto.filter(t => t.assigneeId !== effAssigneeId || t.secondControllerId !== effSecondControllerId);
                    if (needsDecision.length > 0) {
                        conflicts.push({ controlId: control.id, controlCode: control.controlId, name: control.name, type: 'ASSIGNMENT', reason: 'Atama değişikliği için devam eden/onay bekleyen görev kararı gerekli', assigneeId: effAssigneeId, secondControllerId: effSecondControllerId, ongoingTasks: needsDecision });
                    }
                }
                const existingTasks = await this.prisma.controlTest.findMany({ where: { scopeId: realScope.id } });
                const { moved, toCancel: cancel, toCreate: create, protectedTasks } = this.controlScopeService.scheduleChanges(
                    realScope, frequency, year, selectedMonths, referenceMonth, existingTasks, includePastPeriods,
                    { plannedStartDate: item.plannedStartDate ?? realScope.plannedStartDate,
                        plannedEndDate: item.plannedEndDate ?? realScope.plannedEndDate,
                        controlDate },
                );
                const protectedCount = protectedTasks.length;
                taskMoved += moved.size; // takvimde taşınan bekleyen test: kodu korunur, yeni test açılmaz
                const keptTasks = existingTasks.filter(t => !['IPTAL', 'KAPSAM_DISI'].includes(t.status) && !cancel.includes(t));
                if (item.inScope && isPeriodic && create.length === 0 && keptTasks.length === 0) {
                    noUpcomingTasks.push({ controlId: control.id, controlCode: control.controlId, name: control.name, frequency });
                }
                toModify.push({
                    controlId: control.id, controlCode: control.controlId, name: control.name,
                    fromFrequency: realScope.frequency, toFrequency: frequency, toCreate: create.length, toCancel: cancel.length, protectedCount,
                    assigneeChange: assignmentChanged ? { from: realScope.assigneeId ?? null, to: effAssigneeId } : null,
                    secondControllerChange: assignmentChanged ? { from: realScope.secondControllerId ?? null, to: effSecondControllerId } : null,
                });
                taskToCreate += create.length; taskToCancel += cancel.length; taskProtected += protectedCount;
            }
        }

        const assignmentConflicts = conflicts.filter(c => c.type === 'ASSIGNMENT');
        const userIds = [...new Set<string>(assignmentConflicts.flatMap(c => [
            c.assigneeId, c.secondControllerId,
            ...c.ongoingTasks.flatMap((t: { assigneeId: string | null; secondControllerId: string | null }) => [t.assigneeId, t.secondControllerId]),
        ]).filter(Boolean))];
        if (userIds.length > 0) {
            const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } });
            const names = new Map(users.map(u => [u.id, `${u.firstName} ${u.lastName}`]));
            const label = (id: string | null) => id ? names.get(id) ?? 'Kullanıcı bulunamadı' : 'Atanmamış';
            for (const conflict of assignmentConflicts) {
                conflict.assigneeName = label(conflict.assigneeId);
                conflict.secondControllerName = label(conflict.secondControllerId);
                conflict.ongoingTasks = conflict.ongoingTasks.map((t: { id: string; testNo: string; status: string; assigneeId: string | null; secondControllerId: string | null }) => ({ ...t, assigneeName: label(t.assigneeId), secondControllerName: label(t.secondControllerId) }));
            }
        }

        const savedAssignmentDecisions = (draft.status === 'APPROVED' || draft.status === 'PENDING_APPROVAL') && Array.isArray(draft.assignmentDecisions)
            ? draft.assignmentDecisions
            : undefined;

        return {
            toAdd, toRemove, toModify, conflicts, missingSchedule, assignmentBlocked, noUpcomingTasks,
            retrospectivePlans: items.filter(item => item.inScope && item.retrospectiveReason).map(item => ({
                controlId: item.controlId, code: controlById.get(item.controlId)?.controlId, reason: item.retrospectiveReason,
            })),
            ...(savedAssignmentDecisions && { savedAssignmentDecisions }),
            taskSummary: { toCreate: taskToCreate, toCancel: taskToCancel, protectedCount: taskProtected, moved: taskMoved },
            blocked: conflicts.length > 0 || missingSchedule.length > 0 || assignmentBlocked.length > 0,
        };
    }

    async submitForApproval(year: number, userId: string, permissions: string[], dto: AnnualPlanTransitionDto) {
        await this.assertYearOpen(year);
        const draft = await this.getOrCreateDraft(year, userId);
        if (!['OPEN', 'CHANGES_REQUESTED', 'APPLIED', 'IN_REVIEW'].includes(draft.status)) {
            throw new ConflictException(`Plan ${draft.status} durumundayken yeniden onaya gönderilemez.`);
        }
        if (draft.revision !== dto.expectedRevision) {
            throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyin.');
        }
        const preview = await this.previewApply(year, userId, permissions);
        // Boş plan onaya gönderilmez: onaylanıp uygulanacak hiçbir kapsam değişikliği yoksa onay
        // döngüsü yalnız anlamsız bir "onaylandı/uygulandı" izi bırakır.
        if (preview.toAdd.length + preview.toRemove.length + preview.toModify.length === 0) {
            throw new BadRequestException({
                code: 'ANNUAL_PLAN_EMPTY',
                message: 'Plan onaya gönderilemedi: taslakta onaylanacak bir değişiklik yok. Önce kontrolleri kapsama alın veya takvim/atama değiştirin.',
            });
        }
        const decisions = dto.assignmentDecisions ?? [];
        const expectedTasks = new Map<string, string>();
        for (const conflict of preview.conflicts.filter(c => c.type === 'ASSIGNMENT')) {
            for (const task of conflict.ongoingTasks) expectedTasks.set(task.id, conflict.controlId);
        }
        const decided = new Set<string>();
        for (const decision of decisions) {
            if (!['KEEP', 'REASSIGN'].includes(decision.action) || decided.has(decision.taskId) || expectedTasks.get(decision.taskId) !== decision.controlId) {
                throw new BadRequestException('Görev kararı geçersiz veya önizleme güncelliğini yitirdi.');
            }
            decided.add(decision.taskId);
        }
        const unresolved = preview.conflicts.some(c => c.type !== 'ASSIGNMENT' || c.ongoingTasks.some((t: { id: string }) => !decided.has(t.id)));
        if (unresolved || preview.missingSchedule.length > 0 || preview.assignmentBlocked.length > 0) {
            throw new BadRequestException({
                code: 'ANNUAL_PLAN_PREVIEW_BLOCKED',
                message: 'Plan onaya gönderilemedi: eksik takvim, atama veya çözümlenmemiş görev kararı var.',
                preview,
            });
        }

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision, status: draft.status },
                data: {
                    status: 'PENDING_APPROVAL', submittedAt: new Date(), submittedById: userId,
                    approvedAt: null, approvedById: null, approvedRevision: null,
                    assignmentDecisions: decisions as any,
                    decisionNote: dto.note?.trim() || null, decidedById: null,
                },
            });
            if (claim.count === 0) throw new ConflictException('Plan durumu değişti. Sayfayı yenileyin.');
            await tx.auditLog.create({
                data: { userId, action: 'ANNUAL_PLAN_SUBMIT', entityType: 'AnnualPlanDraft', entityId: draft.id, newValue: { year, revision: draft.revision, note: dto.note?.trim() || null } },
            });
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id } });
        });
    }

    async approve(year: number, userId: string, dto: AnnualPlanDecisionDto) {
        const draft = await this.getOrCreateDraft(year, userId);
        if (draft.status !== 'PENDING_APPROVAL') throw new ConflictException('Yalnız onay bekleyen plan onaylanabilir.');
        if (draft.revision !== dto.expectedRevision) throw new ConflictException('Plan revision değişti. Sayfayı yenileyin.');
        if (draft.submittedById === userId) throw new ForbiddenException('Onaya gönderdiğiniz planı kendiniz onaylayamazsınız.');

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision, status: 'PENDING_APPROVAL' },
                data: {
                    status: 'APPROVED', approvedAt: new Date(), approvedById: userId,
                    approvedRevision: dto.expectedRevision, decisionNote: dto.note?.trim() || null, decidedById: userId,
                },
            });
            if (claim.count === 0) throw new ConflictException('Plan durumu değişti. Sayfayı yenileyin.');
            // Onaylanan planın değişmez snapshot'ı (parametreler, tatiller, ekip, kalemler, toplamlar) — revizyon geçmişi.
            let revisionNo: number | null = null;
            if (this.planning && (tx as any).annualPlanRevision) {
                const snap = await this.planning.buildRevisionSnapshot(year, tx);
                const last = await tx.annualPlanRevision.findFirst({ where: { year }, orderBy: { revisionNo: 'desc' }, select: { revisionNo: true } });
                revisionNo = (last?.revisionNo ?? 0) + 1;
                await tx.annualPlanRevision.create({
                    data: { year, revisionNo, draftRevision: draft.revision, status: 'APPROVED', approvedById: userId, items: snap.items as any, totals: snap.totals as any,
                        parameterSnapshot: snap.parameterSnapshot as any, note: dto.note?.trim() || null },
                });
            }
            await tx.auditLog.create({
                data: { userId, action: 'ANNUAL_PLAN_APPROVE', entityType: 'AnnualPlanDraft', entityId: draft.id, newValue: { year, revision: draft.revision, planRevisionNo: revisionNo, note: dto.note?.trim() || null } },
            });
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id } });
        });
    }

    async requestChanges(year: number, userId: string, dto: AnnualPlanDecisionDto) {
        const note = dto.note?.trim();
        if (!note) throw new BadRequestException('Değişiklik talebi gerekçesi zorunludur.');
        const draft = await this.getOrCreateDraft(year, userId);
        if (!['PENDING_APPROVAL', 'APPROVED', 'IN_REVIEW'].includes(draft.status)) {
            throw new ConflictException('Yalnız incelemedeki, onay bekleyen veya onaylanmış plan için değişiklik istenebilir.');
        }
        if (draft.revision !== dto.expectedRevision) throw new ConflictException('Plan revision değişti. Sayfayı yenileyin.');

        return this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision, status: draft.status },
                data: {
                    status: 'CHANGES_REQUESTED', approvedAt: null, approvedById: null,
                    approvedRevision: null, decisionNote: note, decidedById: userId,
                },
            });
            if (claim.count === 0) throw new ConflictException('Plan durumu değişti. Sayfayı yenileyin.');
            await tx.auditLog.create({
                data: { userId, action: 'ANNUAL_PLAN_REQUEST_CHANGES', entityType: 'AnnualPlanDraft', entityId: draft.id, newValue: { year, revision: draft.revision, note } },
            });
            return tx.annualPlanDraft.findUniqueOrThrow({ where: { id: draft.id } });
        });
    }

    // ─── Planı Uygula: TEK transaction, tümü ya da hiçbiri ───────────────────
    async applyPlan(year: number, userId: string, permissions: string[], dto: ApplyPlanDto) {
        await this.assertYearOpen(year);
        const draft = await this.getOrCreateDraft(year, userId);
        if (draft.status !== 'APPROVED' || draft.approvedRevision !== dto.expectedRevision) {
            throw new ConflictException({
                code: 'ANNUAL_PLAN_NOT_APPROVED',
                message: 'Yalnız onaylanmış ve değişmemiş plan revision uygulanabilir.',
            });
        }
        if (draft.revision !== dto.expectedRevision) {
            throw new ConflictException('Taslak son önizlemeden sonra değişmiş. Lütfen yeniden önizleyin.');
        }

        const remaining = await this.prisma.annualPlanDraftItem.findMany({ where: { draftId: draft.id, appliedAt: null }, include: { occurrences: { where: { active: true }, select: { id: true, periodKey: true } } } });
        const selection = dto.controlIds?.length ? new Set(dto.controlIds) : null;
        const items = selection ? remaining.filter(item => selection.has(item.controlId)) : remaining;
        if (!items.length || (selection && items.length !== selection.size)) {
            throw new BadRequestException('Seçilen kontroller onaylı ve uygulanmamış plan kalemleri olmalıdır.');
        }
        const partial = items.length < remaining.length;
        const preview = await this.previewApply(year, userId, permissions, dto.controlIds);
        // Kararlar yalnızca seçili yılın güncel önizlemesindeki görevlere aittir.
        const remainingControlIds = new Set(items.map(item => item.controlId));
        const decisions = (dto.assignmentDecisions?.length ? dto.assignmentDecisions :
            (Array.isArray(draft.assignmentDecisions) ? draft.assignmentDecisions.filter(decision => remainingControlIds.has((decision as any).controlId)) : [])) as any[];
        const expectedTasks = new Map<string, string>();
        for (const conflict of preview.conflicts.filter(c => c.type === 'ASSIGNMENT')) {
            for (const task of conflict.ongoingTasks) expectedTasks.set(task.id, conflict.controlId);
        }
        const decided = new Set<string>();
        for (const decision of decisions) {
            if (!['KEEP', 'REASSIGN'].includes(decision.action) || decided.has(decision.taskId) || expectedTasks.get(decision.taskId) !== decision.controlId) {
                throw new BadRequestException('Görev kararı geçersiz veya önizleme güncelliğini yitirdi. Önizlemeyi yeniden açın.');
            }
            decided.add(decision.taskId);
        }
        const unresolved = preview.conflicts.some(c => c.type !== 'ASSIGNMENT' || c.ongoingTasks.some((t: { id: string }) => !decided.has(t.id)));
        if (unresolved || preview.missingSchedule.length > 0 || preview.assignmentBlocked.length > 0) {
            return { applied: false, requiresDecision: true, ...preview };
        }

        const controls = await this.prisma.control.findMany({ where: { id: { in: items.map(i => i.controlId) }, deletedAt: null } });
        const controlById = new Map(controls.map(c => [c.id, c]));
        const realScopes = await this.prisma.controlYearScope.findMany({ where: { controlId: { in: items.map(i => i.controlId) }, year } });
        const realScopeByControl = new Map(realScopes.map(s => [s.controlId, s]));

        const result = await this.prisma.$transaction(async (tx) => {
            const claim = await tx.annualPlanDraft.updateMany({
                where: { id: draft.id, revision: dto.expectedRevision, status: 'APPROVED', approvedRevision: dto.expectedRevision },
                data: {
                    revision: { increment: 1 }, status: partial ? 'APPROVED' : 'APPLIED',
                    ...(partial && { approvedRevision: draft.revision + 1 }),
                    lastAppliedAt: new Date(), lastAppliedById: userId, updatedById: userId,
                },
            });
            if (claim.count === 0) {
                throw new ConflictException('Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin.');
            }

            let added = 0, removed = 0, modified = 0, tasksCreated = 0;
            for (const item of items) {
                const control = controlById.get(item.controlId);
                if (!control) continue;
                const realScope = realScopeByControl.get(item.controlId);
                const realActive = !!realScope && realScope.status === 'ACTIVE';

                const effAssigneeId = item.assigneeId ?? realScope?.assigneeId ?? null;
                const effSecondControllerId = item.secondControllerId ?? realScope?.secondControllerId ?? null;
                const frequencyChanged = item.frequency && item.frequency !== realScope?.frequency;
                const referenceMonthChanged = (item.referenceMonth != null && item.referenceMonth !== realScope?.referenceMonth) || this.scheduleMonthsChanged(item, realScope);
                const assignmentChanged = realActive && (effAssigneeId !== (realScope.assigneeId ?? null) || effSecondControllerId !== (realScope.secondControllerId ?? null));

                const planningValues: Record<string, unknown> = {};
                for (const f of PLANNING_ITEM_FIELDS) if ((item as any)[f] !== null && (item as any)[f] !== undefined) planningValues[f] = (item as any)[f];
                if (Array.isArray(item.monthAssignments)) planningValues.monthAssignments = item.monthAssignments;
                const planningChanged = realActive ? this.planningDiff(item, realScope) : {};
                const scheduleChanged = frequencyChanged || referenceMonthChanged || assignmentChanged || item.retrospectiveReason
                    || 'plannedStartDate' in planningChanged || 'plannedEndDate' in planningChanged;

                const occurrenceIds = new Map((item.occurrences ?? []).map(occurrence => [occurrence.periodKey, occurrence.id]));

                if (item.inScope && !realActive) {
                    const r = await this.controlScopeService.addScope(item.controlId, {
                        planning: planningValues, occurrenceIds, includePastPeriods: Boolean(item.retrospectiveReason),
                        years: [year],
                        frequency: item.frequency ?? undefined,
                        referenceMonth: item.referenceMonth ?? undefined,
                        selectedMonths: item.selectedMonths.length > 0 ? item.selectedMonths : undefined,
                        plannedControlDate: item.frequency ? item.controlDate : undefined,
                        assigneeId: effAssigneeId ?? undefined,
                        secondControllerId: effSecondControllerId ?? undefined,
                    } as any, userId, tx);
                    added++; tasksCreated += r.results[0]?.tasksCreated ?? 0;
                } else if (!item.inScope && realActive) {
                    const r = await this.controlScopeService.removeScope(item.controlId, year, { reason: item.reason || 'Yıllık Plan uygulaması ile kapsam dışı bırakıldı' }, userId, tx);
                    if (!r.requiresDecision) removed++;
                } else if (item.inScope && realActive && scheduleChanged) {
                    // Geçerlilik/süre değerleri yeni görev üretiminden önce uygulanır.
                    const { monthAssignments, ...schedulePlanning } = planningChanged;
                    if (Object.keys(schedulePlanning).length) {
                        await tx.controlYearScope.update({ where: { id: realScope.id }, data: schedulePlanning });
                        await tx.auditLog.create({
                            data: { userId, action: 'SCOPE_PLANNING_CHANGE', entityType: 'ControlYearScope', entityId: realScope.id,
                            oldValue: Object.fromEntries(Object.keys(schedulePlanning).map(key => [key, realScope[key as keyof typeof realScope] ?? null])),
                            newValue: schedulePlanning as Prisma.InputJsonObject },
                        });
                    }
                    const r: any = await this.controlScopeService.changePeriodicity(item.controlId, year, {
                        occurrenceIds, includePastPeriods: Boolean(item.retrospectiveReason), frequency: item.frequency,
                        // Takvimde düzensiz aya taşıma: referans ayı açıkça null gönderilir, aylar selectedMonths'tan gelir.
                        referenceMonth: item.frequency ? item.referenceMonth : item.referenceMonth ?? undefined,
                        selectedMonths: item.selectedMonths.length > 0 ? item.selectedMonths : undefined,
                        plannedControlDate: item.frequency ? item.controlDate : undefined,
                        monthAssignments: monthAssignments as MonthAssignment[] | undefined,
                        assigneeId: effAssigneeId ?? undefined, secondControllerId: effSecondControllerId ?? undefined,
                        assignmentDecisions: decisions.filter(d => d.controlId === item.controlId).map(({ taskId, action }) => ({ taskId, action })),
                        reason: item.reason || 'Yıllık Plan uygulaması',
                    } as any, userId, tx);
                    // previewApply zaten bu durumu conflicts'e alıp bloklamış olmalı — burası
                    // ikinci bir savunma katmanı: yine de gelirse TÜM transaction rollback olur
                    // (Madde 16: "kısmi kapsam/task/atama kalmaz").
                    if (r.requiresAssignmentDecision) {
                        throw new ConflictException(`Kontrol ${item.controlId}: atama değişikliği için devam eden task kararı gerekli — önce önizleyin.`);
                    }
                    modified++; tasksCreated += r.created;
                } else if (item.inScope && realActive && Object.keys(planningChanged).length) {
                    await tx.controlYearScope.update({ where: { id: realScope.id }, data: planningChanged });
                    if (Array.isArray(planningChanged.monthAssignments)) {
                        await this.controlScopeService.updateWaitingMonthAssignments(tx, realScope, planningChanged.monthAssignments as MonthAssignment[]);
                    }
                    await tx.auditLog.create({
                        data: { userId, action: 'SCOPE_PLANNING_CHANGE', entityType: 'ControlYearScope', entityId: realScope.id,
                            oldValue: Object.fromEntries(Object.keys(planningChanged).map(k => [k, (realScope as any)[k] ?? null])), newValue: planningChanged as any },
                    });
                    modified++;
                }
            }
            const retrospectiveItems = items.filter(item => !!item.retrospectiveReason);
            if (retrospectiveItems.length) {
                await tx.annualPlanDraftItem.updateMany({
                    where: { id: { in: retrospectiveItems.map(item => item.id) } },
                    data: { retrospectiveReason: null },
                });
                await tx.auditLog.create({
                    data: { userId, action: 'ANNUAL_PLAN_RETROSPECTIVE_APPLIED', entityType: 'AnnualPlanDraft', entityId: draft.id,
                        newValue: { year, approvedById: draft.approvedById,
                            controls: retrospectiveItems.map(item => ({ controlId: item.controlId, reason: item.retrospectiveReason })) } },
                });
            }
            // Onaylı revizyon uygulandı; önceki uygulanmış revizyonlar geçmiş olarak kalır (SUPERSEDED).
            // Uygulanan kalemler damgalanır (kısmi ya da tam). Sonraki düzenleme yalnız değişen kalemi
            // yeniden açar (upsertItems appliedAt: null); takvim "onay bekleyen" sayısını buna göre gösterir.
            await tx.annualPlanDraftItem.updateMany({
                where: { draftId: draft.id, controlId: { in: items.map(item => item.controlId) } },
                data: { appliedAt: new Date() },
            });
            if (!partial && (tx as any).annualPlanRevision) {
                const rev = await tx.annualPlanRevision.findFirst({ where: { year, status: 'APPROVED' }, orderBy: { revisionNo: 'desc' } });
                if (rev) {
                    await tx.annualPlanRevision.updateMany({ where: { year, status: 'APPLIED' }, data: { status: 'SUPERSEDED' } });
                    await tx.annualPlanRevision.update({ where: { id: rev.id }, data: { status: 'APPLIED', appliedAt: new Date() } });
                }
            }

            await tx.auditLog.create({
                data: {
                    userId, action: 'ANNUAL_PLAN_APPLY', entityType: 'AnnualPlanDraft', entityId: draft.id,
                    newValue: { year, added, removed, modified, tasksCreated, itemCount: items.length, partial, controlIds: items.map(item => item.controlId), assignmentDecisions: decisions.map(d => ({ controlId: d.controlId, taskId: d.taskId, action: d.action })) },
                },
            });

            return { added, removed, modified, tasksCreated };
        });

        return { applied: true, requiresDecision: false, ...result };
    }
}
