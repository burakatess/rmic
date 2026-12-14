import { loadOrganization } from './planning-organization';
import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AccessScopeService } from '../../../common/services/access-scope.service';
import { controllerIneligibility, type EligibilityCandidate } from '../../../common/services/controller-eligibility';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import type { MonthAssignment } from '../month-assignment';
import { computePeriodCode } from '../period-code.util';
import { computeScopePeriods, filterPeriodsByValidity, scopeMonthsFor, TURKISH_MONTH_INDEX, usesReferenceMonth } from '../control-period.util';
import type { AnnualPlanDraftItemPatchDto } from '../dto/annual-plan.dto';
import {
    calendar, compute, defaultMonths, freqInfo, itemCalc, MONTHS_TR, paramIndex, PlanItemInput, PlanningInput, PlanningResult, scenario, ScenarioParams, suggestAssignments, suggestMonths,
} from './planning-calc';
import { FREQUENCY_LABELS, NATURE_LABELS, AUTOMATION_LABELS, CURRENT_PARAM_GROUPS, isCurrentPlanningParam, PLAN_STATUS_LABELS } from './planning-meta';
import { PlanningParamService } from './planning-param.service';
import { controlSnapshot, isoDay, SNAPSHOT_CONTROL_INCLUDE } from './planning-snapshot';

export type AnalysisMode = 'plan' | 'actual' | 'approved';
type Db = Prisma.TransactionClient | PrismaService;

const monthsFromLabels = (labels: string[] | null | undefined) =>
    (labels || []).map((l) => (TURKISH_MONTH_INDEX[l] !== undefined ? TURKISH_MONTH_INDEX[l] + 1 : Number(l))).filter((m) => m >= 1 && m <= 12).sort((a, b) => a - b);
const nn = <T>(v: T | '' | undefined): T | null => (v === '' || v === undefined ? null : (v as T));

/** Planlamaya giren, yıla özel değer taşıyabilen alanlar (taslak > uygulanmış kapsam > kapsam snapshot'ı > kontrol). */
const YEAR_FIELDS = ['technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours', 'secondReviewRequired', 'priorityCode'] as const;

/**
 * Planlama hesaplarının tek veri kaynağı: DB'den yılın planlama girdisini kurar, hesap motorunu çalıştırır ve tüm
 * ekranların ortak çıktısını üretir. Etkin değer önceliği mevcut Yıllık Plan ile aynıdır: taslak kalemi > uygulanmış
 * kapsam (ControlYearScope) > kapsamın donmuş snapshot'ı > ana kontrol.
 */
@Injectable()
export class PlanningService {
    constructor(private prisma: PrismaService, private params: PlanningParamService, @Optional() private accessScope?: AccessScopeService) { }

    /** Yılın planlama girdisi. mode: plan (taslak dahil etkin plan) | actual (yalnız uygulanmış) | approved (son onaylı revizyon). */
    async loadInput(year: number, mode: AnalysisMode = 'plan', db: Db = this.prisma): Promise<{ input: PlanningInput; meta: any }> {
        if (mode === 'approved') {
            const rev = await db.annualPlanRevision.findFirst({ where: { year, status: { in: ['APPROVED', 'APPLIED'] } }, orderBy: { revisionNo: 'desc' } });
            if (!rev) throw new NotFoundException(`${year} yılı için onaylanmış plan revizyonu yok.`);
            const snap = rev.parameterSnapshot as any;
            return {
                input: { year, params: snap.params, holidays: snap.holidays, team: snap.team, optGroups: snap.optGroups, articles: snap.articles, items: rev.items as any },
                meta: { source: 'approved', revisionNo: rev.revisionNo, approvedAt: rev.approvedAt, paramSourceYear: year, inheritedParams: false, controls: snap.controls ?? {} },
            };
        }
        const [paramSet, holidays, team, optGroups, draft] = await Promise.all([
            this.params.getParams(year, db),
            db.holiday.findMany({ where: { date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } } }),
            db.planningTeamMember.findMany({ where: { year }, include: { user: { select: { firstName: true, lastName: true, isActive: true, deletedAt: true } } } }),
            db.controlOptimizationGroup.findMany(),
            db.annualPlanDraft.findUnique({ where: { year }, select: { id: true, status: true, revision: true } }),
        ]);
        const organization = await loadOrganization(db, year);
        const directors = new Map(organization.directorates.map(row => [row.id, row]));
        const controls = await db.control.findMany({
            where: {
                deletedAt: null,
                OR: [
                    { inventoryYears: { some: { year } } },
                    { inventoryYears: { none: {} } },
                    { yearScopes: { some: { year } } },
                    ...(draft ? [{ annualPlanDraftItems: { some: { draftId: draft.id } } }] : []),
                ],
            },
            include: {
                ...SNAPSHOT_CONTROL_INCLUDE,
                inventoryYears: { where: { year }, select: { definition: true } },
                yearScopes: { where: { year } },
                annualPlanDraftItems: draft ? { where: { draftId: draft.id }, include: { occurrences: { where: { active: true }, orderBy: { slot: 'asc' } } } }
                    : { where: { id: '__none__' }, include: { occurrences: true } },
            },
            orderBy: { controlId: 'asc' },
        });
        const items: PlanItemInput[] = [];
        const controlMeta: Record<string, any> = {};
        // Takvim "Test Üretim Durumu" ve ay kutucuklarının kilidi: yılın operasyonel testleri (iptal/kapsam dışı hariç).
        const yearTests = await db.controlTest.findMany({
            where: { year, deletedAt: null, controlId: { in: controls.map(c => c.id) }, status: { notIn: ['IPTAL', 'KAPSAM_DISI'] } },
            select: { controlId: true, testNo: true, status: true, plannedDate: true, planningOccurrenceId: true },
            orderBy: { plannedDate: 'asc' },
        });
        type TestStat = { generated: number; started: number; completed: number; byMonth: Record<number, { testNo: string; status: string }> };
        const testStats = new Map<string, TestStat>();
        for (const test of yearTests) {
            const stat = testStats.get(test.controlId) ?? { generated: 0, started: 0, completed: 0, byMonth: {} };
            stat.generated++;
            if (test.status !== 'BEKLIYOR') stat.started++;
            if (test.status === 'TAMAMLANDI' || test.status === 'ONAYLANDI') stat.completed++;
            if (test.plannedDate) stat.byMonth[new Date(test.plannedDate).getMonth() + 1] = { testNo: test.testNo, status: test.status };
            testStats.set(test.controlId, stat);
        }
        for (const c of controls) {
            const scope = c.yearScopes[0];
            const activeScope = scope && scope.status === 'ACTIVE' ? scope : null;
            const di = mode === 'plan' ? c.annualPlanDraftItems[0] : undefined;
            const snap = (activeScope?.attributesSnapshot as Record<string, any> | null) ?? null;
            const annual = c.inventoryYears?.[0]?.definition as Record<string, any> | undefined;
            const base: Record<string, any> = (mode === 'plan' && di ? annual : null) ?? snap ?? annual ?? controlSnapshot(c);
            const inScope = di ? di.inScope : !!activeScope;
            const frequency = (di?.frequency ?? activeScope?.frequency ?? annual?.frequency ?? c.frequency) as string;
            const hasDraftSchedule = !!di?.frequency;
            const referenceMonth = hasDraftSchedule ? di.referenceMonth : activeScope?.referenceMonth ?? null;
            const selected = hasDraftSchedule ? di.selectedMonths : activeScope?.selectedMonths ?? annual?.selectedMonths ?? c.selectedMonths;
            const controlDate = hasDraftSchedule ? di.controlDate : activeScope?.controlDate ?? annual?.controlDate ?? c.controlDate;
            let months: number[];
            if (frequency === 'AD_HOC') {
                months = controlDate ? [new Date(controlDate).getMonth() + 1] : monthsFromLabels(selected).slice(0, 1);
            } else if (usesReferenceMonth(frequency)) months = monthsFromLabels(scopeMonthsFor(frequency as any, referenceMonth, selected));
            else months = [];
            const yearVal = (f: (typeof YEAR_FIELDS)[number]) => {
                const d = di ? (di as any)[f] : null;
                if (d !== null && d !== undefined) return d;
                const s = activeScope ? (activeScope as any)[f] : null;
                if (s !== null && s !== undefined) return s;
                return base[f] ?? null;
            };
            const startY = isoDay(di?.plannedStartDate ?? activeScope?.plannedStartDate ?? null);
            const endY = isoDay(di?.plannedEndDate ?? activeScope?.plannedEndDate ?? null);
            const item: PlanItemInput = {
                controlId: c.id, code: activeScope?.code ?? computePeriodCode(c.controlId, year), name: (base.name as string) ?? c.name,
                description: activeScope?.snapshotDescription ?? annual?.description ?? c.description, active: inScope,
                frequency, months,
                gmyId: base.directorateId && directors.has(base.directorateId) ? directors.get(base.directorateId)?.gmyId ?? null : base.gmyId ?? null, directorateId: base.directorateId ?? null, orgUnitId: base.orgUnitId ?? null, areaCode: base.areaCode ?? null,
                subAreaCode: base.subAreaCode ?? null, kindCode: base.kindCode ?? null, nature: base.nature ?? null, methodCode: base.methodCode ?? null,
                priorityCode: yearVal('priorityCode'), technicalDepth: yearVal('technicalDepth'), prepHours: yearVal('prepHours'), execHours: yearVal('execHours'),
                evalHours: yearVal('evalHours'), secondReviewHours: yearVal('secondReviewHours'), secondReviewRequired: yearVal('secondReviewRequired'),
                automation: base.automation ?? null, automationPotential: base.automationPotential ?? null, automationType: base.automationType ?? null,
                automationDetail: base.automationDetail ?? null, optimizationGroupId: base.optimizationGroupId ?? null,
                monthAssignments: (di?.monthAssignments ?? activeScope?.monthAssignments ?? []) as unknown as MonthAssignment[],
                assigneeId: nn(di?.assigneeId ?? activeScope?.assigneeId ?? null), secondControllerId: nn(di?.secondControllerId ?? activeScope?.secondControllerId ?? null),
                // Kontrol düzeyinde geçerlilik yok (2026-12); yalnız yıla özel planlanan başlangıç/bitiş.
                validFrom: startY, validTo: endY,
                riskIds: base.riskIds ?? [], regulationArticleIds: base.regulationArticleIds ?? [], hasMehaz: !!base.hasMehaz,
            };
            items.push(item);
            const periods = frequency === 'AD_HOC' && !months.length ? [] : computeScopePeriods(frequency as typeof c.frequency, year, {
                selectedMonths: selected, referenceMonth, controlDate: controlDate ? new Date(controlDate) : null,
            });
            const testMonths = filterPeriodsByValidity(periods, startY ? new Date(startY) : null, endY ? new Date(endY) : null)
                .map(period => period.targetDate.getMonth() + 1);
            controlMeta[c.id] = {
                controlCode: c.controlId, description: activeScope?.snapshotDescription ?? annual?.description ?? c.description, status: inScope ? 'ACTIVE' : 'PASSIVE', eligible: true,
                hasScope: !!activeScope, scopeId: activeScope?.id ?? null, scopeCode: activeScope?.code ?? null, removedScope: scope?.status === 'REMOVED',
                inDraft: !!di, occurrences: di?.occurrences ?? [], retrospectiveReason: di?.retrospectiveReason ?? null, referenceMonth, controlDate, testMonths,
                pendingAction: di ? (di.inScope === !!activeScope ? 'MODIFY' : di.inScope ? 'ADD' : 'REMOVE') : 'NONE',
                draftApplied: !!di?.appliedAt,
                tests: testStats.get(c.id) ?? { generated: 0, started: 0, completed: 0, byMonth: {} },
                versionBehind: !!activeScope && activeScope.controlVersion != null && c.version > activeScope.controlVersion,
                version: c.version, plannedStartDate: startY, plannedEndDate: endY, planningNote: di?.planningNote ?? activeScope?.planningNote ?? null,
                yearOverrides: Object.fromEntries(YEAR_FIELDS.map((f) => [f, (di as any)?.[f] ?? (activeScope as any)?.[f] ?? null])),
            };
        }
        const articleIds = [...new Set(items.flatMap((i) => i.regulationArticleIds || []))];
        const articles = articleIds.length
            ? await db.regulationArticle.findMany({ where: { id: { in: articleIds } }, select: { id: true, articleCode: true, regulationId: true, regulation: { select: { name: true, issuer: true } } } })
            : [];
        const input: PlanningInput = {
            year,
            params: paramSet.params.map((p: any) => ({ group: p.group, code: p.code, name: p.name, parentCode: p.parentCode, value: p.value, isActive: p.isActive, sortOrder: p.sortOrder })),
            holidays: holidays.map((h) => ({ date: isoDay(h.date)!, halfDay: h.halfDay })),
            team: team.map((t) => ({
                userId: t.userId, name: `${t.user.firstName} ${t.user.lastName}`.trim(), isActive: t.isActive && t.user.isActive && !t.user.deletedAt,
                dailyHours: t.dailyHours, leaveDays: t.leaveDays, trainingDays: t.trainingDays, meetingRate: t.meetingRate, adminRate: t.adminRate,
                otherRate: t.otherRate, reserveRate: t.reserveRate, areaCodes: t.areaCodes,
            })),
            optGroups: optGroups.map((g) => ({ id: g.id, code: g.code, name: g.name, synergyRate: g.synergyRate, isActive: g.isActive })),
            articles: articles.map((a) => ({ id: a.id, regulationId: a.regulationId, regulationName: a.regulation.name, group: a.regulation.issuer || 'Diğer', articleCode: a.articleCode })),
            items,
        };
        return { input, meta: { source: mode, paramSourceYear: paramSet.sourceYear, inheritedParams: paramSet.inherited, draftStatus: draft?.status ?? null, draftRevision: draft?.revision ?? 0, controls: controlMeta } };
    }

    async computeYear(year: number, mode: AnalysisMode = 'plan', db: Db = this.prisma) {
        const { input, meta } = await this.loadInput(year, mode, db);
        return { input, meta, res: compute(input) };
    }

    async previewCalendarItem(year: number, patch: AnnualPlanDraftItemPatchDto) {
        const { input, meta } = await this.loadInput(year);
        const original = input.items.find(item => item.controlId === patch.controlId);
        if (!original) throw new NotFoundException('Kontrol seçili planlama yılında bulunamadı.');
        const control = meta.controls[patch.controlId];
        const scheduleChanged = patch.frequency !== undefined || patch.selectedMonths !== undefined || patch.referenceMonth !== undefined;
        const frequency = patch.frequency ?? original.frequency;
        const referenceMonth = scheduleChanged ? patch.referenceMonth ?? null : control.referenceMonth;
        const selectedMonths = scheduleChanged
            ? scopeMonthsFor(frequency, referenceMonth, patch.selectedMonths)
            : original.months.map(month => MONTHS_TR[month - 1]);
        const controlDate = patch.controlDate ?? (scheduleChanged ? null : control.controlDate);
        const validFrom = patch.plannedStartDate === undefined ? original.validFrom : patch.plannedStartDate;
        const validTo = patch.plannedEndDate === undefined ? original.validTo : patch.plannedEndDate;
        if (validFrom && validTo && validFrom > validTo) throw new BadRequestException('Planlanan başlangıç tarihi bitiş tarihinden sonra olamaz.');
        const months = scheduleChanged ? (frequency === 'AD_HOC' && controlDate ? [new Date(controlDate).getMonth() + 1] : monthsFromLabels(selectedMonths)) : original.months;
        const item = {
            ...original, active: patch.inScope, frequency, months, validFrom, validTo,
            prepHours: patch.prepHours ?? original.prepHours, execHours: patch.execHours ?? original.execHours,
            evalHours: patch.evalHours ?? original.evalHours, secondReviewHours: patch.secondReviewHours ?? original.secondReviewHours,
        };
        const params = paramIndex(input.params);
        const result = itemCalc(item, params, calendar(year, params, input.holidays), year);
        const periods = computeScopePeriods(frequency as Parameters<typeof computeScopePeriods>[0], year, {
            selectedMonths, referenceMonth, controlDate: controlDate ? new Date(controlDate) : null,
        });
        const testMonths = frequency === 'AD_HOC' && !controlDate && !selectedMonths.length ? []
            : filterPeriodsByValidity(periods, validFrom ? new Date(validFrom) : null, validTo ? new Date(validTo) : null)
                .map(period => period.targetDate.getMonth() + 1);
        const { item: _item, fi, ...metrics } = result;
        return {
            ...metrics, frequency, freqName: fi?.name ?? FREQUENCY_LABELS[frequency] ?? frequency, months, testMonths,
            inScope: patch.inScope, active: patch.inScope, plannedStartDate: validFrom ?? null, plannedEndDate: validTo ?? null,
        };
    }

    /** Tüm planlama ekranlarının ortak çıktısı (JSON-güvenli). */
    async analysis(year: number, mode: AnalysisMode = 'plan') {
        const { input, meta, res } = await this.computeYear(year, mode);
        const lookups = await this.lookups(input, res);
        const yearInfo = await this.params.lockState(year);
        let previous: any = null;
        try {
            const prevExists = await this.prisma.controlYearScope.count({ where: { year: year - 1 } }) + await this.prisma.annualPlanDraft.count({ where: { year: year - 1 } });
            if (prevExists) previous = this.compareTwo((await this.computeYear(year - 1, 'plan')).res, res);
        } catch { previous = null; }
        return {
            year, mode, meta: { ...meta, controls: undefined }, yearInfo: { ...yearInfo, planStatusLabel: yearInfo.planStatus ? PLAN_STATUS_LABELS[yearInfo.planStatus] : 'Plan yok' },
            ...this.serialize(res, meta.controls),
            previous, lookups,
        };
    }

    serialize(res: PlanningResult, controlMeta: Record<string, any> = {}) {
        const rows = res.rowsAll.map((r) => ({
            ...r.item, ...(controlMeta[r.item.controlId] || {}),
            inScope: r.item.active, counts: r.counts, annual: r.annual, unit: r.unit, src: r.src, secondRequired: r.secondRequired, firstUnit: r.firstUnit,
            unitTotal: r.unitTotal, workload: r.workload, firstWL: r.firstWL, secondWL: r.secondWL, monthlyWL: r.monthlyWL, monthlyFirst: r.monthlyFirst,
            monthlySecond: r.monthlySecond, missing: r.missing, auto: r.auto ?? null, freqName: r.fi?.name ?? FREQUENCY_LABELS[r.item.frequency] ?? r.item.frequency,
        }));
        const { ranked, ...autoSum } = res.autoSum;
        return {
            cal: { months: res.cal.months, weekdays: res.cal.weekdays, work: res.cal.work, capDays: res.cal.capDays, holidayLoss: res.cal.holidayLoss, holidaysDefined: res.cal.holidaysDefined },
            sys: res.PI.sys, totals: res.totals, monthly: res.monthly, peak: res.peak, low: res.low, staff: res.staff, unassigned: res.unassigned,
            by: res.by, warnings: res.warnings.filter(warning => warning.code !== 'WEIGHTS'), coverage: res.coverage, autoSum: { ...autoSum, ranked: ranked.slice(0, 200) }, opt: res.opt, donemSonu: res.donemSonu, rows,
        };
    }

    private async lookups(input: PlanningInput, res: PlanningResult) {
        const userIds = [...new Set(input.items.flatMap((i) => [i.assigneeId, i.secondControllerId]).filter(Boolean) as string[])];
        const [organization, users, risks] = await Promise.all([
            loadOrganization(this.prisma, input.year),
            userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, isActive: true, email: true } }) : [],
            this.prisma.risk.findMany({ where: { deletedAt: null }, select: { id: true, riskId: true, name: true, status: true, directorateId: true, dogalRiskSeviyesi: true } }),
        ]);
        const params: Record<string, { code: string; name: string; parentCode?: string | null; isActive?: boolean; value?: any }[]> = {};
        for (const g of Object.keys(res.PI.byGroup)) params[g] = res.PI.byGroup[g].filter(isCurrentPlanningParam).map((p) => ({ code: p.code, name: p.name, parentCode: p.parentCode, isActive: p.isActive, value: p.value }));
        return {
            ...organization, risks,
            users: Object.fromEntries(users.map((u) => [u.id, { name: `${u.firstName} ${u.lastName}`.trim(), isActive: u.isActive, email: u.email }])),
            params, paramGroups: CURRENT_PARAM_GROUPS, frequencyLabels: FREQUENCY_LABELS, natureLabels: NATURE_LABELS, automationLabels: AUTOMATION_LABELS,
        };
    }

    // ─────────────────────────────── yıllar arası karşılaştırma

    /** İki yıl: kalıcı kontrol kimliği (Control.id) üzerinden — ada göre eşleştirme yapılmaz. */
    compareTwo(a: PlanningResult, b: PlanningResult) {
        const ma = new Map(a.rows.map((r) => [r.item.controlId, r]));
        const mb = new Map(b.rows.map((r) => [r.item.controlId, r]));
        const added = b.rows.filter((r) => !ma.has(r.item.controlId)).map((r) => r.item.controlId);
        const removed = a.rows.filter((r) => !mb.has(r.item.controlId)).map((r) => r.item.controlId);
        const freqChanged: any[] = [], durationChanged: any[] = [], assigneeChanged: any[] = [], monthsChanged: any[] = [], orgChanged: any[] = [];
        for (const rb of b.rows) {
            const ra = ma.get(rb.item.controlId);
            if (!ra) continue;
            if (ra.item.frequency !== rb.item.frequency) freqChanged.push({ controlId: rb.item.controlId, from: ra.item.frequency, to: rb.item.frequency, execFrom: ra.annual, execTo: rb.annual });
            else if (ra.item.months.join(',') !== rb.item.months.join(',')) monthsChanged.push({ controlId: rb.item.controlId, from: ra.item.months, to: rb.item.months });
            if (Math.abs(ra.unitTotal - rb.unitTotal) > 1e-9) durationChanged.push({ controlId: rb.item.controlId, from: ra.unitTotal, to: rb.unitTotal });
            if (ra.item.assigneeId !== rb.item.assigneeId || ra.item.secondControllerId !== rb.item.secondControllerId) assigneeChanged.push({ controlId: rb.item.controlId });
            if (ra.item.directorateId !== rb.item.directorateId || ra.item.orgUnitId !== rb.item.orgUnitId) orgChanged.push({ controlId: rb.item.controlId, from: ra.item.directorateId, to: rb.item.directorateId });
        }
        const revised = new Set([...freqChanged, ...durationChanged, ...monthsChanged, ...orgChanged].map((x) => x.controlId));
        return { fromYear: a.year, toYear: b.year, added, removed, freqChanged, monthsChanged, durationChanged, assigneeChanged, orgChanged, revisedCount: revised.size,
            delta: { active: b.totals.active - a.totals.active, exec: b.totals.exec - a.totals.exec, workload: b.totals.workload - a.totals.workload, capacity: b.totals.capacity - a.totals.capacity } };
    }

    async compare(years: number[]) {
        const ys = [...new Set(years)].sort((a, b) => a - b);
        if (ys.length < 2) throw new BadRequestException('En az iki yıl seçiniz.');
        const results = [] as { year: number; mode: AnalysisMode; res: PlanningResult }[];
        for (const y of ys) {
            // Onaylı revizyonu olan yıl kendi donmuş verisiyle karşılaştırılır (güncel parametrelerden etkilenmez).
            const hasRev = await this.prisma.annualPlanRevision.count({ where: { year: y, status: { in: ['APPROVED', 'APPLIED'] } } });
            const draft = await this.prisma.annualPlanDraft.findUnique({ where: { year: y }, select: { status: true } });
            const mode: AnalysisMode = hasRev && draft?.status === 'APPLIED' ? 'approved' : 'plan';
            results.push({ year: y, mode, res: (await this.computeYear(y, mode)).res });
        }
        const metrics = results.map(({ year, mode, res }) => ({
            year, mode,
            active: res.totals.active, passive: res.totals.passive, exec: res.totals.exec, workload: res.totals.workload, firstWL: res.totals.firstWL, secondWL: res.totals.secondWL,
            manDays: res.totals.manDays, teamSize: res.totals.teamSize, capacity: res.totals.capacity, util: res.totals.util, peakUtil: res.peak.util,
            gmys: res.totals.gmys, dirs: res.totals.dirs, orgUnits: res.totals.orgUnits, unassigned: res.totals.unassignedCount,
            riskCovered: res.rows.filter((r) => (r.item.riskIds || []).length).length, regulationCovered: res.rows.length - res.coverage.noRegulation.length,
            automated: res.rows.filter((r) => r.item.automation && r.item.automation !== 'MANUAL').length,
            highPotential: (res.by.potential.YUKSEK || { count: 0 }).count, autoPriorityGain: res.autoSum.inCGross,
            avgDepth: res.rows.length ? res.rows.reduce((a, r) => a + (Number(r.item.technicalDepth) || 0), 0) / res.rows.length : 0,
            byFrequency: Object.fromEntries(Object.entries(res.by.frequency).map(([k, v]) => [k, { count: v.count, exec: v.exec, wl: v.wl }])),
            byDirectorate: Object.fromEntries(Object.entries(res.by.directorate).map(([k, v]) => [k, { count: v.count, wl: v.wl }])),
            byArea: Object.fromEntries(Object.entries(res.by.area).map(([k, v]) => [k, { name: v.name, count: v.count, wl: v.wl }])),
            monthlyWL: res.monthly.map((m) => m.wl),
        }));
        const pairs = results.slice(1).map((r, i) => this.compareTwo(results[i].res, r.res));
        const tests = await this.prisma.controlTest.findMany({
            where: { year: { in: ys }, deletedAt: null, status: { notIn: ['IPTAL', 'KAPSAM_DISI'] } },
            select: {
                year: true, controlId: true, status: true, findingStatus: true, referencedFindingId: true, actualHours: true,
                findings: { select: { id: true } }, findingLinks: { select: { findingId: true } },
            },
        });
        const operations = new Map<string, { planned: number; completed: number; withFindings: number; actualHours: number | null; findingIds: Set<string> }>();
        for (const test of tests) {
            const key = `${test.controlId}:${test.year}`;
            const value = operations.get(key) ?? { planned: 0, completed: 0, withFindings: 0, actualHours: null, findingIds: new Set<string>() };
            value.planned++;
            if (test.status === 'TAMAMLANDI' || test.status === 'ONAYLANDI') value.completed++;
            if (test.actualHours != null) value.actualHours = (value.actualHours ?? 0) + test.actualHours;
            if (test.findingStatus === 'BULGUSU_VAR') value.withFindings++;
            if (test.referencedFindingId) value.findingIds.add(test.referencedFindingId);
            for (const finding of test.findings) value.findingIds.add(finding.id);
            for (const finding of test.findingLinks) value.findingIds.add(finding.findingId);
            operations.set(key, value);
        }
        const details = Object.fromEntries(results.map(({ year, res }) => [
            year, Object.fromEntries(res.rowsAll.map(row => {
                const item = row.item;
                const actual = operations.get(`${item.controlId}:${year}`);
                return [item.controlId, {
                    name: item.name, description: item.description, frequency: item.frequency,
                    assigneeId: item.assigneeId, secondControllerId: item.secondControllerId,
                    directorateId: item.directorateId, orgUnitId: item.orgUnitId,
                    executions: row.annual, estimatedHours: row.workload,
                    riskCount: item.riskIds?.length ?? 0, regulationCount: item.regulationArticleIds?.length ?? 0,
                    plannedTests: actual?.planned ?? 0, completedTests: actual?.completed ?? 0, actualHours: actual?.actualHours ?? null,
                    resultsWithFindings: actual?.withFindings ?? 0, findings: actual?.findingIds.size ?? 0,
                }];
            })),
        ]));
        const names: Record<string, { code: string; name: string }> = {};
        for (const { res } of results) for (const r of res.rowsAll) names[r.item.controlId] = { code: r.item.code, name: r.item.name };
        return { years: ys, metrics, pairs, controls: names, details };
    }

    // ─────────────────────────────── senaryo ve öneriler

    async runScenario(year: number, params: ScenarioParams) {
        const { input } = await this.loadInput(year, 'plan');
        const out = scenario(input, params);
        const { base, ...rest } = out;
        return { ...rest, baseTotals: base.totals, baseMonthly: base.monthly };
    }

    async suggestMonthsFor(year: number, controlIds: string[]) {
        const { input } = await this.loadInput(year, 'plan');
        const set = new Set(controlIds);
        const others = { ...input, items: input.items.filter((i) => !set.has(i.controlId)) };
        const res = compute(others);
        const extra = new Array(12).fill(0);
        const out: { controlId: string; months: number[]; referenceMonth: number | null }[] = [];
        for (const it of input.items.filter((i) => set.has(i.controlId))) {
            const fi = freqInfo(res.PI, it.frequency);
            if (!fi || fi.tip !== 'Periyodik' || fi.aralik === 1) { out.push({ controlId: it.controlId, months: [], referenceMonth: null }); continue; }
            const one = compute({ ...input, items: [{ ...it, months: defaultMonths(fi, 1), validFrom: null, validTo: null }] }).rows[0];
            const months = suggestMonths(res, fi, one.unitTotal, extra);
            months.forEach((m) => { extra[m - 1] += one.unitTotal; });
            out.push({ controlId: it.controlId, months, referenceMonth: months[0] });
        }
        return out;
    }

    async suggestAssignmentsFor(year: number, mode: 'missing' | 'all') {
        const { res } = await this.computeYear(year, 'plan');
        if (!res.staff.some((s) => s.teamMember && s.isActive)) throw new BadRequestException(`${year} yılı için aktif ekip üyesi tanımlı değil; önce Ekip ve Kapasite Planı'nı doldurunuz.`);
        // Kayıtta uygulanan kuralın aynısı (ControlScopeService.validateAssignment): yetki + kayıt kapsamı.
        const ids = res.staff.map((s) => s.userId);
        const users = await this.prisma.user.findMany({
            where: { id: { in: ids } },
            select: { id: true, isActive: true, role: { select: { permissions: true } }, directorateMemberships: { select: { directorateId: true } } },
        });
        const byId = new Map<string, EligibilityCandidate>(users.map((u) => [u.id, { isActive: u.isActive, permissions: u.role?.permissions as EligibilityCandidate['permissions'], directorateIds: u.directorateMemberships.map((m) => m.directorateId) }]));
        const enforced = this.accessScope?.isEnforced() ?? false;
        return suggestAssignments(res, mode, (userId, role, dir) => {
            const u = byId.get(userId);
            return !!u && controllerIneligibility(u, role, dir, enforced) === null;
        });
    }

    /** Onay anı snapshot'ı: girdinin tamamı (parametreler, tatiller, ekip, kalemler) + toplamlar. */
    async buildRevisionSnapshot(year: number, db: Db) {
        const { input, meta } = await this.loadInput(year, 'plan', db);
        const res = compute(input);
        const items = input.items.filter((i) => i.active);
        const controls = Object.fromEntries(items.map((i) => [i.controlId, { code: i.code, name: i.name, controlCode: meta.controls[i.controlId]?.controlCode }]));
        return {
            items,
            totals: { ...res.totals, monthly: res.monthly.map((m) => ({ exec: m.exec, wl: m.wl, cap: m.cap })) },
            parameterSnapshot: { params: input.params, holidays: input.holidays, team: input.team, optGroups: input.optGroups, articles: input.articles, controls },
        };
    }
}
