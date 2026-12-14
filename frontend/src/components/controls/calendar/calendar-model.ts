// Yıllık Kontrol Takvimi — saf hesap modeli (spec 6.2–6.6). Kalıcı karar her zaman backend'dedir;
// buradaki hesaplar yalnız kaydedilmemiş değişikliklerin anlık simülasyonu ve sürükleme kurallarıdır.
import { computeMonthGroup, MONTH_LABELS_TR, REFERENCE_MONTH_INTERVAL } from '@/lib/month-group';
import type { MonthlyRow, PlanRow, StaffRow } from '@/types/planning';

export interface CalendarSettings {
    frequency?: string;
    referenceMonth?: number | null;
    selectedMonths?: string[];
    plannedStartDate?: string;
    plannedEndDate?: string;
    prepHours?: number;
    execHours?: number;
    evalHours?: number;
    secondReviewHours?: number;
}
export type CalendarPreview = Pick<PlanRow, 'active' | 'inScope' | 'frequency' | 'freqName' | 'months' | 'testMonths' | 'annual' | 'counts'
    | 'unit' | 'src' | 'secondRequired' | 'firstUnit' | 'unitTotal' | 'workload' | 'firstWL' | 'secondWL'
    | 'monthlyWL' | 'monthlyFirst' | 'monthlySecond' | 'missing' | 'plannedStartDate' | 'plannedEndDate'>;

/** Kaydedilmemiş satır değişikliği. months: geçerlilik dışında kalan aylar dahil tam dönem dizilimi. */
export interface RowChange {
    /** Toplu "Plana al": plan dışı kontrol kaydedilmeden simülasyonda plana alınır. */
    scopeIn?: boolean;
    months?: number[];
    assigneeId?: string | null;
    secondControllerId?: string | null;
    settings?: CalendarSettings;
    preview?: CalendarPreview;
}
export type Changes = Record<string, RowChange>;

/** Testi başlamış/tamamlanmış ay kutucuğu taşınamaz (spec 10.3–10.4). */
export const LOCKED_TEST_STATUSES = new Set(['DEVAM_EDIYOR', 'TAMAMLANDI', 'ONAYLANDI', 'ONAY_BEKLIYOR', 'GERI_GONDERILDI']);
const MONTHLY_TEST_FREQUENCIES = new Set(['DAILY', 'WEEKLY', 'MONTHLY']);

export const isMovable = (frequency: string) => frequency in REFERENCE_MONTH_INTERVAL || frequency === 'AD_HOC';

/** Satırın test üretilecek ayları (spec 6.3): günlük/haftalık/aylık her ay bir test; dönemsel/arızi kendi ayları. */
export function testMonths(row: PlanRow, change?: RowChange): number[] {
    if (row.testMonths) return row.testMonths;
    if (change?.months) return [...change.months].sort((a, b) => a - b);
    if (MONTHLY_TEST_FREQUENCIES.has(row.frequency)) return row.counts.flatMap((count, index) => (count > 0 ? [index + 1] : []));
    if (row.months.length) return [...row.months].sort((a, b) => a - b);
    return row.counts.flatMap((count, index) => (count > 0 ? [index + 1] : []));
}

/**
 * Bir aydaki (simüle edilmiş) çipin karşılık geldiği üretilmiş test. Backend bekleyen testi dönem
 * sırasına göre taşır (control-scope.service scheduleChanges): n. çip n. testi taşır, kodu korunur.
 */
export function testForMonth(row: PlanRow, change: RowChange | undefined, month: number): { testNo: string; status: string; fromMonth: number } | null {
    const byMonth = row.tests?.byMonth ?? {};
    const generatedMonths = Object.keys(byMonth).map(Number).sort((a, b) => a - b);
    const current = testMonths(row, change);
    const index = current.indexOf(month);
    // Kaydedilmemiş ya da kaydedilip henüz üretilmemiş taşıma: n. planlı ay n. üretilmiş testi taşır.
    const frequencyChanged = change?.settings?.frequency !== undefined;
    const fromMonth = !frequencyChanged && index >= 0 && generatedMonths.length === current.length ? generatedMonths[index] : month;
    return byMonth[fromMonth] ? { ...byMonth[fromMonth], fromMonth } : null;
}

/**
 * Bir kutucuk `to` ayına bırakılınca satırın yeni ayları. Dönemsel kontrolde kutucuklar birlikte hareket eder
 * ve aralık korunur (3 aylıkta Oca→Oca/Nis/Tem/Eki, 6 aylıkta Şub→Şub/Ağu, yıllıkta tek ay);
 * arızi kontrolde yalnız sürüklenen kutucuk taşınır.
 */
export function movedMonths(frequency: string, months: number[], from: number, to: number): number[] {
    const interval = REFERENCE_MONTH_INTERVAL[frequency];
    if (interval) return computeMonthGroup(frequency, ((to - 1) % interval) + 1);
    return months.map(month => (month === from ? to : month)).sort((a, b) => a - b);
}

/**
 * Sürüklenen kutucuğun bırakılabileceği aylar (spec 6.4): kontrolün dolu ayları, geçerlilik dışındaki aylar
 * ve (cari yılda) geçmiş aylar hariç her ay. Dönemsel kontrolde dizilimin geri kalanı aralıkla birlikte gelir.
 * Geçmiş aya test ayrı yetki ve onayla eklenir (spec 9.3).
 */
export function allowedTargets(row: PlanRow, months: number[], from: number, opts: { year: number; today?: Date }): number[] {
    if (!isMovable(row.frequency)) return [];
    const today = opts.today ?? new Date();
    const firstOpen = opts.year < today.getFullYear() ? 13 : opts.year === today.getFullYear() ? today.getMonth() + 1 : 1;
    const open = (month: number) => {
        const date = new Date(Date.UTC(opts.year, month, 0));
        while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
        const day = date.toISOString().slice(0, 10);
        return month >= firstOpen && !(row.plannedStartDate && day < row.plannedStartDate) && !(row.plannedEndDate && day > row.plannedEndDate);
    };
    const result: number[] = [];
    for (let month = 1; month <= 12; month++) {
        if (month === from || months.includes(month)) continue;
        // Bırakılan ay açık olmalı; dizilimin geçmişte/geçerlilik dışında kalan ayları backend'de olduğu gibi test üretmez.
        if (open(month) && movedMonths(row.frequency, months, from, month).length) result.push(month);
    }
    return result;
}

/** Ay listesini kayıt biçimine çevirir: düzenli dizilim referans ayla, düzensiz dizilim ay adlarıyla saklanır. */
export function monthsPayload(frequency: string, months: number[]): { referenceMonth: number | null; selectedMonths: string[] } {
    const sorted = [...months].sort((a, b) => a - b);
    const labels = sorted.map(month => MONTH_LABELS_TR[month - 1]);
    if (frequency === 'AD_HOC') return { referenceMonth: null, selectedMonths: labels };
    const regular = computeMonthGroup(frequency, sorted[0]);
    const isRegular = regular.length === sorted.length && regular.every((month, index) => month === sorted[index]);
    return isRegular ? { referenceMonth: sorted[0], selectedMonths: labels } : { referenceMonth: null, selectedMonths: labels };
}

/** Kaydedilmemiş değişiklikleri satıra uygular: ay kaydırması aylık uygulama/iş yükü dizilerini de kaydırır. */
export function simulateRow(row: PlanRow, change?: RowChange): PlanRow {
    if (!change) return row;
    row = change.preview ? { ...row, ...change.preview } : row;
    const next: PlanRow = { ...row, ...(change.scopeIn && { inScope: true, active: true }), assigneeId: change.assigneeId !== undefined ? change.assigneeId : row.assigneeId,
        secondControllerId: change.secondControllerId !== undefined ? change.secondControllerId : row.secondControllerId };
    if (change.months) {
        const before = row.months.length ? row.months : testMonths(row);
        const after = [...change.months].sort((a, b) => a - b);
        const shift = (values: number[]) => {
            const out = new Array(12).fill(0);
            values.forEach((value, index) => { if (!before.includes(index + 1)) out[index] += value; });
            before.forEach((month, index) => { const target = after[index]; if (target) out[target - 1] += values[month - 1]; });
            return out;
        };
        next.counts = shift(row.counts);
        next.monthlyWL = shift(row.monthlyWL);
        next.monthlyFirst = shift(row.monthlyFirst);
        next.monthlySecond = shift(row.monthlySecond);
        next.months = after;
        if (row.testMonths) next.testMonths = row.testMonths.map(month => after[before.indexOf(month)] ?? month);
    }
    return next;
}

export type PlanningStatus = 'NOT_PLANNED' | 'REMOVING' | 'INCOMPLETE' | 'UNSAVED' | 'PENDING' | 'PLANNED';
export const PLANNING_STATUS_LABEL: Record<PlanningStatus, string> = {
    NOT_PLANNED: 'Planlanmadı', REMOVING: 'Plandan çıkarılacak', INCOMPLETE: 'Eksik', UNSAVED: 'Kaydedilmedi', PENDING: 'Onay bekliyor', PLANNED: 'Planlandı',
};

/** Eksik planlama alanları (spec 7.1): kontrolcü, takvim ve süre. */
export function missingFields(row: PlanRow): string[] {
    const missing: string[] = [];
    if (!row.assigneeId) missing.push('1. kontrolcü');
    // Test üretimi periyodik kontrolde iki kontrolcüyü de ister (backend previewApply assignmentBlocked).
    if ((row.secondRequired || row.frequency !== 'AD_HOC') && !row.secondControllerId) missing.push('2. kontrolcü');
    if (testMonths(row).length === 0) missing.push('takvim');
    if (!(row.unitTotal > 0)) missing.push('tahmini süre');
    return missing;
}

/** Değişen ve planda olup kontrolcüsü/ayı eksik kontroller. Kaydı engellemez (taslak); kayıttan sonra uyarı gösterilir. */
export function saveBlockers(rows: PlanRow[], changes: Changes): { code: string; missing: string[] }[] {
    return rows.filter(row => changes[row.controlId] && row.inScope)
        .map(row => ({ code: row.code, missing: missingFields(row) }))
        .filter(entry => entry.missing.length > 0);
}

export function planningStatus(row: PlanRow, changed: boolean): PlanningStatus {
    if (!row.inScope) return row.inDraft ? 'REMOVING' : 'NOT_PLANNED';
    if (changed) return 'UNSAVED';
    if (missingFields(row).length) return 'INCOMPLETE';
    if (row.inDraft && !row.draftApplied) return 'PENDING';
    return 'PLANNED';
}

export type GenerationStatus = 'NONE' | 'PARTIAL' | 'DONE' | 'NA';
export function generationStatus(row: PlanRow): { status: GenerationStatus; generated: number; planned: number } {
    const months = row.inScope ? testMonths(row) : [];
    const planned = months.length;
    const generated = row.tests?.generated ?? 0;
    if (!row.inScope && generated === 0) return { status: 'NA', generated, planned };
    if (generated === 0) return { status: 'NONE', generated, planned };
    const covered = row.testMonths ? months.filter(month => row.tests?.byMonth[month]).length : generated;
    return { status: covered >= planned ? 'DONE' : 'PARTIAL', generated: row.testMonths ? covered : generated, planned };
}

export interface LiveKpis {
    plannedControls: number; plannedTests: number; monthlyTests: number[]; monthlyWL: number[]; monthlyCap: number[]; monthlyUtil: number[];
    totalWL: number; totalCap: number; util: number; overMonths: number[]; unassigned: number; incomplete: number; notGenerated: number; notPlanned: number;
    byPerson: { userId: string; name: string; wl: number; cap: number; util: number }[];
    byDirectorate: { id: string; tests: number; wl: number }[];
}

/** Spec 6.6 göstergeleri — simüle edilmiş satırlardan (kaydedilmemiş değişiklikler dahil). */
export function liveKpis(rows: PlanRow[], monthly: MonthlyRow[], staff: StaffRow[], overThreshold: number): LiveKpis {
    const planned = rows.filter(row => row.inScope);
    const monthlyTests = new Array(12).fill(0);
    const monthlyWL = new Array(12).fill(0);
    const people = new Map<string, number>();
    const dirs = new Map<string, { tests: number; wl: number }>();
    let plannedTests = 0;
    for (const row of planned) {
        const months = testMonths(row);
        plannedTests += months.length;
        months.forEach(month => { monthlyTests[month - 1]++; });
        row.monthlyWL.forEach((value, index) => { monthlyWL[index] += value; });
        if (row.assigneeId) people.set(row.assigneeId, (people.get(row.assigneeId) ?? 0) + row.firstWL);
        if (row.secondControllerId) people.set(row.secondControllerId, (people.get(row.secondControllerId) ?? 0) + row.secondWL);
        const dir = dirs.get(row.directorateId ?? '—') ?? { tests: 0, wl: 0 };
        dir.tests += months.length;
        dir.wl += row.workload;
        dirs.set(row.directorateId ?? '—', dir);
    }
    const monthlyCap = monthly.map(month => month.cap);
    const monthlyUtil = monthlyWL.map((wl, index) => (monthlyCap[index] ? wl / monthlyCap[index] : 0));
    const totalWL = monthlyWL.reduce((a, b) => a + b, 0);
    const totalCap = monthlyCap.reduce((a, b) => a + b, 0);
    const staffById = new Map(staff.map(person => [person.userId, person]));
    return {
        plannedControls: planned.length, plannedTests, monthlyTests, monthlyWL, monthlyCap, monthlyUtil, totalWL, totalCap,
        util: totalCap ? totalWL / totalCap : 0,
        overMonths: monthlyUtil.flatMap((util, index) => (monthlyCap[index] && util > overThreshold ? [index + 1] : [])),
        unassigned: planned.filter(row => !row.assigneeId || ((row.secondRequired || row.frequency !== 'AD_HOC') && !row.secondControllerId)).length,
        incomplete: planned.filter(row => missingFields(row).length > 0).length,
        notGenerated: planned.filter(row => (row.tests?.generated ?? 0) === 0).length,
        notPlanned: rows.filter(row => !row.inScope).length,
        byPerson: [...people.entries()].map(([userId, wl]) => {
            const person = staffById.get(userId);
            const cap = person?.cap.capacity ?? 0;
            return { userId, name: person?.name ?? 'Ekip dışı', wl, cap, util: cap ? wl / cap : 0 };
        }).sort((a, b) => b.util - a.util || b.wl - a.wl),
        byDirectorate: [...dirs.entries()].map(([id, value]) => ({ id, ...value })).sort((a, b) => b.tests - a.tests),
    };
}

/** Kaydedilmemiş değişiklikleri backend taslak kalemlerine çevirir. */
export function changesToItems(rows: Map<string, PlanRow>, changes: Changes) {
    return Object.entries(changes).flatMap(([controlId, change]) => {
        const row = rows.get(controlId);
        if (!row) return [];
        const item: Record<string, unknown> = { controlId, inScope: true, ...change.settings };
        const frequency = change.settings?.frequency ?? row.frequency;
        if (change.months) Object.assign(item, { frequency, ...monthsPayload(frequency, change.months), reason: 'Takvimde ay değişikliği' });
        if (change.assigneeId !== undefined) item.assigneeId = change.assigneeId ?? '';
        if (change.secondControllerId !== undefined) item.secondControllerId = change.secondControllerId ?? '';
        return [item];
    });
}
