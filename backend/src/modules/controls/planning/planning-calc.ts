import { monthAssignment, type MonthAssignment } from '../month-assignment';
/**
 * BTİK yıllık planlama hesap motoru — TEK KAYNAK.
 *
 * BT İç Kontrol Planlama Platformu'nun (HTML, js/core/calc.js) hesap metodolojisinin TypeScript
 * karşılığıdır. Saf fonksiyonlardır: DB/IO yok, girdiyi değiştirmez; aynı girdi → aynı çıktı.
 * Dashboard, plan, takvim, dağılım, kapasite, iş yükü, organizasyon, portföy, matris, karşılaştırma,
 * simülasyon ve import etkisi ekranlarının TÜMÜ bu motorun çıktısını kullanır (PlanningService).
 *
 * Metodoloji (kaynak Excel ile mutabık — planning-calc.spec.ts):
 * - Günlük: ayın iş günü (SYS.GUNLUK_ESAS=TAKVIM_GUNU ise takvim günü).
 * - Haftalık: ayda SYS.HAFTA_GUN gününe denk gelen gün sayısı (tam gün tatil SYS.HAFTA_TATIL_ATLA ile atlanır).
 * - Aylık: her ay 1. Dönemsel (2/3/4/6/12 ay): her periyot penceresinde tam 1 ay. Arızi: seçilen ayda 1.
 * - Birim süre = hz + uyg + deg (+ ik). Boş süre = DERINLIK[seviye] × SIKLIK.carpan (2 ondalık).
 *   İkinci kontrolcü süresi, sıklık/kontrol ikinci kontrolcü gerektirmiyorsa 0.
 * - İş yükü = yıllık uygulama × birim süre. 1. kontrolcü (hz+uyg+deg) ve 2. kontrolcü (ik) yükleri ayrı kişilere.
 * - Kapasite = (haftaİçi − tatilKaybı − izin − eğitim) × günlükSaat × (1 − toplantı − idari − diğer − rezerv).
 * - Geçerlilik aralığı (yıl ortası ekleme/pasife alma): uygulama, hedef günü aralıkta olan dönemler için sayılır.
 */

export const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const MSHORT_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

export const round = (x: number, d = 2): number => {
    const p = Math.pow(10, d);
    return Math.round((x + Number.EPSILON) * p) / p;
};
const r2 = (x: number) => round(x, 2);
const sum = <T>(arr: T[], f?: (x: T) => number): number => arr.reduce((a, x) => a + ((f ? f(x) : (x as unknown as number)) || 0), 0);
const zeros = (n = 12) => new Array<number>(n).fill(0);
const range = (n: number, s = 0) => Array.from({ length: n }, (_, i) => i + s);
const addArr = (a: number[], b: number[], k = 1) => a.map((x, i) => x + (b[i] || 0) * k);

// ------------------------------------------------------------------ tipler

export interface PlanningParam {
    group: string;
    code: string;
    name: string;
    parentCode?: string | null;
    value?: any;
    isActive?: boolean;
    sortOrder?: number;
}

export interface HolidayInput { date: string; halfDay: boolean } // YYYY-MM-DD

/** SIKLIK parametresinin değeri. tip: Günlük | Haftalık | Periyodik | Arızi */
export interface FreqInfo {
    code: string;
    name: string;
    tip: 'Günlük' | 'Haftalık' | 'Periyodik' | 'Arızi';
    aralik: number;
    carpan: number;
    ikinci: boolean;
    donemSonu: number;
    active?: boolean;
}

export interface PlanItemInput {
    controlId: string; // kalıcı kimlik (Control.id)
    code: string; // görünen kod (BTK-XXXX / dönem kodu)
    name: string;
    description?: string;
    active: boolean; // yıl kapsamında ve aktif mi
    frequency: string; // ControlFrequency değeri = SIKLIK kodu
    months: number[]; // 1-12 planlanan uygulama ayları (dönemsel/arızi)
    gmyId?: string | null;
    directorateId?: string | null;
    orgUnitId?: string | null;
    areaCode?: string | null;
    subAreaCode?: string | null;
    kindCode?: string | null;
    nature?: string | null;
    methodCode?: string | null;
    priorityCode?: string | null;
    technicalDepth?: number | null;
    prepHours?: number | null;
    execHours?: number | null;
    evalHours?: number | null;
    secondReviewHours?: number | null;
    secondReviewRequired?: boolean | null;
    automation?: string | null; // MANUAL / AUTOMATED / SEMI_AUTOMATED (gerçekleşmiş)
    automationPotential?: string | null;
    automationType?: string | null;
    automationDetail?: { zorluk?: string; veriErisim?: string; kazanimOrani?: number | null; gelistirme?: number | null; senaryoC?: boolean | null } | null;
    optimizationGroupId?: string | null;
    assigneeId?: string | null;
    secondControllerId?: string | null;
    monthAssignments?: MonthAssignment[];
    validFrom?: string | null; // YYYY-MM-DD
    validTo?: string | null;
    riskIds?: string[];
    regulationArticleIds?: string[];
    hasMehaz?: boolean;
    status?: string; // PLAN durumu etiketi (NEW/CHANGED/...) — yalnız gösterim
}

export interface TeamMemberInput {
    userId: string;
    name: string;
    isActive: boolean;
    dailyHours?: number | null;
    leaveDays?: number | null;
    trainingDays?: number | null;
    meetingRate?: number | null;
    adminRate?: number | null;
    otherRate?: number | null;
    reserveRate?: number | null;
    areaCodes?: string[];
}

export interface OptGroupInput { id: string; code: string; name: string; synergyRate: number; isActive: boolean }

export interface RegulationArticleInput { id: string; regulationId: string; regulationName: string; group: string; articleCode: string }

export interface PlanningInput {
    year: number;
    params: PlanningParam[];
    holidays: HolidayInput[];
    items: PlanItemInput[];
    team: TeamMemberInput[];
    optGroups?: OptGroupInput[];
    articles?: RegulationArticleInput[];
}

// ------------------------------------------------------------------ parametre indeksi

export interface ParamIndex {
    byGroup: Record<string, PlanningParam[]>;
    get(group: string, code: string | number | null | undefined): PlanningParam | undefined;
    sys: Record<string, any>;
    name(group: string, code: string | null | undefined): string;
}

export function paramIndex(params: PlanningParam[]): ParamIndex {
    const byGroup: Record<string, PlanningParam[]> = {};
    for (const p of params) (byGroup[p.group] = byGroup[p.group] || []).push(p);
    for (const g of Object.keys(byGroup)) byGroup[g].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    const get = (g: string, code: any) =>
        code === null || code === undefined || code === '' ? undefined : (byGroup[g] || []).find((p) => String(p.code) === String(code));
    const sys: Record<string, any> = {};
    for (const p of byGroup.SYS || []) sys[p.code] = p.value;
    return { byGroup, get, sys, name: (g, code) => { const p = get(g, code); return p ? p.name : (code || ''); } };
}

// ------------------------------------------------------------------ takvim

export interface MonthCal { no: number; name: string; cal: number; weekdays: number; work: number; half: number; capDays: number; daily: number; weekly: number }
export interface CalendarResult { months: MonthCal[]; weekdays: number; work: number; capDays: number; holidayLoss: number; holidaysDefined: boolean; workDays: string[]; fullHolidays: string[] }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isoWeekday = (d: Date) => { const x = d.getUTCDay(); return x === 0 ? 7 : x; }; // 1=Pzt..7=Paz

export function calendar(year: number, PI: ParamIndex, holidays: HolidayInput[]): CalendarResult {
    const sys = PI.sys;
    const weekend = new Set<number>((sys.HAFTA_SONU || [6, 7]).map(Number));
    const full = new Set(holidays.filter((h) => !h.halfDay).map((h) => h.date));
    const half = new Set(holidays.filter((h) => h.halfDay).map((h) => h.date));
    const weekDay = Number(sys.HAFTA_GUN || 1);
    const skip = sys.HAFTA_TATIL_ATLA !== false;
    const months: MonthCal[] = [];
    const workDays: string[] = [];
    let holidaysDefined = false;
    for (let m = 1; m <= 12; m++) {
        const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
        let weekdays = 0, work = 0, halfLoss = 0, weekly = 0;
        for (let d = 1; d <= days; d++) {
            const dt = new Date(Date.UTC(year, m - 1, d));
            const s = iso(dt);
            const w = isoWeekday(dt);
            if (full.has(s) || half.has(s)) holidaysDefined = true;
            if (!weekend.has(w)) {
                weekdays++;
                if (!full.has(s)) { work++; workDays.push(s); if (half.has(s)) halfLoss += 0.5; }
            }
            if (w === weekDay && !(skip && full.has(s))) weekly++;
        }
        months.push({ no: m, name: MONTHS_TR[m - 1], cal: days, weekdays, work, half: halfLoss, capDays: work - halfLoss,
            daily: sys.GUNLUK_ESAS === 'TAKVIM_GUNU' ? days : work, weekly });
    }
    const tot = (k: keyof MonthCal) => sum(months, (x) => x[k] as number);
    return { months, weekdays: tot('weekdays'), work: tot('work'), capDays: tot('capDays'), holidayLoss: tot('weekdays') - tot('work') + tot('half'), holidaysDefined, workDays, fullHolidays: [...full].filter((d) => d.startsWith(String(year))) };
}

/** Tatil/hafta sonu ise geriye doğru ilk iş günü (görev hedef tarihi). */
export function previousWorkDay(date: Date, PI: ParamIndex, holidays: HolidayInput[]): Date {
    const weekend = new Set<number>((PI.sys.HAFTA_SONU || [6, 7]).map(Number));
    const full = new Set(holidays.filter((h) => !h.halfDay).map((h) => h.date));
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    for (let i = 0; i < 31; i++) {
        if (!weekend.has(isoWeekday(d)) && !full.has(iso(d))) break;
        d.setUTCDate(d.getUTCDate() - 1);
    }
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

// ------------------------------------------------------------------ sıklık ve ay kuralları

export function freqInfo(PI: ParamIndex, code: string | null | undefined): FreqInfo | null {
    const p = PI.get('SIKLIK', code);
    if (!p) return null;
    return { code: String(code), name: p.name, active: p.isActive, ...(p.value || {}) } as FreqInfo;
}

/** Ay listesi kuralı: her periyot penceresinde tam bir ay. `window` dışındaki pencereler (geçerlilik dışı) boş olabilir. */
export function validateMonths(fi: FreqInfo | null, months: number[] | null | undefined, activeMonths?: Set<number>): string | null {
    if (!fi) return 'Geçersiz kontrol sıklığı';
    if (fi.tip === 'Arızi') {
        const ms = (months || []).map(Number);
        if (ms.length > 1) return 'Arızi kontrol için en fazla bir ay seçilebilir';
        if (ms.some((m) => !(m >= 1 && m <= 12))) return 'Ay değerleri 1–12 arasında tam sayı olmalıdır';
        return null;
    }
    if (fi.tip !== 'Periyodik' || fi.aralik === 1) return null;
    const ms = (months || []).map(Number);
    const need = 12 / fi.aralik;
    if (ms.some((m) => !(m >= 1 && m <= 12) || Math.floor(m) !== m)) return 'Ay değerleri 1–12 arasında tam sayı olmalıdır';
    if (new Set(ms).size !== ms.length) return 'Aynı ay birden fazla kez planlanamaz';
    for (let k = 0; k < need; k++) {
        const lo = k * fi.aralik + 1, hi = (k + 1) * fi.aralik;
        const c = ms.filter((m) => m >= lo && m <= hi).length;
        const windowOpen = !activeMonths || range(fi.aralik, lo).some((m) => activeMonths.has(m));
        if (c > 1 || (c === 0 && windowOpen && !activeMonths)) {
            return `${fi.name} kontrolde her ${fi.aralik} aylık dönemde (${MSHORT_TR[lo - 1]}–${MSHORT_TR[hi - 1]}) tam bir uygulama olmalıdır`;
        }
    }
    if (!activeMonths && ms.length !== need) return `${fi.name} kontrol için yılda ${need} ay seçilmelidir (seçilen: ${ms.length})`;
    return null;
}

/** Başlangıç ayından (1..aralık) ay grubu. start yoksa dönem sonu ayı. */
export function defaultMonths(fi: FreqInfo | null, start?: number | null): number[] {
    if (!fi || fi.tip !== 'Periyodik' || fi.aralik === 1) return range(12, 1);
    const s = ((((start || fi.donemSonu || fi.aralik) - 1) % fi.aralik) + fi.aralik) % fi.aralik + 1;
    return range(12 / fi.aralik).map((k) => s + k * fi.aralik);
}

// ------------------------------------------------------------------ kalem hesabı

export type DurSource = 'Manuel' | 'Varsayılan' | 'EKSİK' | 'Gerekli değil';

export interface ItemCalc {
    item: PlanItemInput;
    fi: FreqInfo | null;
    counts: number[];
    annual: number;
    unit: { hz: number; uyg: number; deg: number; ik: number };
    src: { hz: DurSource; uyg: DurSource; deg: DurSource; ik: DurSource };
    secondRequired: boolean;
    firstUnit: number;
    unitTotal: number;
    workload: number;
    firstWL: number;
    secondWL: number;
    monthlyWL: number[];
    monthlyFirst: number[];
    monthlySecond: number[];
    missing: string[];
    auto?: AutomationCalc;
}

export function resolveUnitHours(
    it: Pick<PlanItemInput, 'frequency' | 'technicalDepth' | 'prepHours' | 'execHours' | 'evalHours' | 'secondReviewHours' | 'secondReviewRequired'>,
    PI: ParamIndex,
    fi = freqInfo(PI, it.frequency),
) {
    const dp = it.technicalDepth ? PI.get('DERINLIK', String(it.technicalDepth)) : undefined;
    const k = fi ? Number(fi.carpan) : 1;
    const secondRequired = it.secondReviewRequired === null || it.secondReviewRequired === undefined ? (fi ? !!fi.ikinci : true) : !!it.secondReviewRequired;
    const unit = { hz: 0, uyg: 0, deg: 0, ik: 0 };
    const src = { hz: 'EKSİK', uyg: 'EKSİK', deg: 'EKSİK', ik: 'EKSİK' } as ItemCalc['src'];
    const manual: Record<keyof typeof unit, number | null | undefined> = { hz: it.prepHours, uyg: it.execHours, deg: it.evalHours, ik: it.secondReviewHours };
    for (const f of ['hz', 'uyg', 'deg', 'ik'] as const) {
        if (f === 'ik' && !secondRequired) { unit.ik = 0; src.ik = 'Gerekli değil'; continue; }
        const v = manual[f];
        if (v !== null && v !== undefined && !Number.isNaN(Number(v))) { unit[f] = Number(v); src[f] = 'Manuel'; }
        else if (dp && dp.value) { unit[f] = r2(Number(dp.value[f]) * k); src[f] = 'Varsayılan'; }
        else { unit[f] = 0; src[f] = 'EKSİK'; }
    }
    return { unit, src, secondRequired };
}

/** Geçerlilik aralığındaki günler (YYYY-MM-DD) — null ise yıl boyu. */
function inRange(day: string, from?: string | null, to?: string | null): boolean {
    return (!from || day >= from) && (!to || day <= to);
}

export function itemCalc(it: PlanItemInput, PI: ParamIndex, cal: CalendarResult, year: number): ItemCalc {
    const fi = freqInfo(PI, it.frequency);
    const missing: string[] = [];
    const counts = zeros();
    const from = it.validFrom || null;
    const to = it.validTo || null;
    const ranged = !!(from || to);
    const monthEnd = (m: number) => iso(new Date(Date.UTC(year, m, 0)));
    const monthStart = (m: number) => iso(new Date(Date.UTC(year, m - 1, 1)));
    // Dönemsel uygulama, ayın son gününden önce/aynı gün geçerliliği başlamış ve ay başından sonra bitmemiş ise sayılır.
    const monthActive = (m: number) => (!from || from <= monthEnd(m)) && (!to || to >= monthStart(m));
    const activeMonths = new Set(range(12, 1).filter(monthActive));

    if (!fi) missing.push('Kontrol sıklığı tanımsız');
    else if (fi.tip === 'Günlük') {
        if (!ranged) cal.months.forEach((m, i) => { counts[i] = m.daily; });
        else if (PI.sys.GUNLUK_ESAS === 'TAKVIM_GUNU') {
            for (let m = 1; m <= 12; m++) for (let d = 1; d <= cal.months[m - 1].cal; d++) {
                if (inRange(iso(new Date(Date.UTC(year, m - 1, d))), from, to)) counts[m - 1]++;
            }
        } else cal.workDays.forEach((d) => { if (inRange(d, from, to)) counts[Number(d.slice(5, 7)) - 1]++; });
    } else if (fi.tip === 'Haftalık') {
        if (!ranged) cal.months.forEach((m, i) => { counts[i] = m.weekly; });
        else {
            const weekDay = Number(PI.sys.HAFTA_GUN || 1);
            const skip = PI.sys.HAFTA_TATIL_ATLA !== false;
            const fullSet = new Set(cal.fullHolidays);
            for (let m = 1; m <= 12; m++) for (let d = 1; d <= cal.months[m - 1].cal; d++) {
                const dt = new Date(Date.UTC(year, m - 1, d));
                const s = iso(dt);
                if (isoWeekday(dt) === weekDay && inRange(s, from, to) && !(skip && fullSet.has(s))) counts[m - 1]++;
            }
        }
    } else if (fi.tip === 'Periyodik' && fi.aralik === 1) {
        for (let m = 1; m <= 12; m++) if (activeMonths.has(m)) counts[m - 1] = 1;
    } else {
        const err = validateMonths(fi, it.months, ranged ? activeMonths : undefined);
        if (err) missing.push('Planlanan aylar: ' + err);
        if (fi.tip === 'Arızi' && !(it.months || []).length) missing.push('Arızi kontrol için uygulama ayı/tarihi seçilmemiş');
        (it.months || []).forEach((m) => { if (m >= 1 && m <= 12 && activeMonths.has(m)) counts[m - 1] = 1; });
    }

    const { unit, src, secondRequired } = resolveUnitHours(it, PI, fi);
    if (Object.values(src).includes('EKSİK')) missing.push('Süre bilgisi eksik (teknik derinlik veya süre girilmemiş) – iş yükü olduğundan düşük görünebilir');
    const firstUnit = unit.hz + unit.uyg + unit.deg;
    const unitTotal = firstUnit + unit.ik;
    const annual = sum(counts);
    return {
        item: it, fi, counts, annual, unit, src, secondRequired, firstUnit, unitTotal,
        workload: annual * unitTotal, firstWL: annual * firstUnit, secondWL: annual * unit.ik,
        monthlyWL: counts.map((c) => c * unitTotal), monthlyFirst: counts.map((c) => c * firstUnit), monthlySecond: counts.map((c) => c * unit.ik), missing,
    };
}

// ------------------------------------------------------------------ kapasite

export interface StaffCapacity {
    saat: number; izin: number; egitim: number; rates: Record<'toplanti' | 'idari' | 'diger' | 'rezerv', number>;
    grossHours: number; holidayHours: number; leaveHours: number; trainingHours: number;
    netDays: number; netHours: number; ded: Record<string, number>; share: number; capacity: number; monthlyCap: number[];
}

export function staffCapacity(s: Partial<TeamMemberInput> | null, PI: ParamIndex, cal: CalendarResult, ovr?: Record<string, number>): StaffCapacity {
    const sys = { ...PI.sys, ...(ovr || {}) };
    const pick = (v: any, d: any) => (v === null || v === undefined || v === '' ? Number(d) : Number(v));
    const saat = pick(s?.dailyHours, sys.GUNLUK_SAAT);
    const izin = pick(s?.leaveDays, sys.IZIN), egitim = pick(s?.trainingDays, sys.EGITIM);
    const rates = { toplanti: pick(s?.meetingRate, sys.TOPLANTI), idari: pick(s?.adminRate, sys.IDARI), diger: pick(s?.otherRate, sys.DIGER), rezerv: pick(s?.reserveRate, sys.REZERV) };
    const netDays = cal.weekdays - cal.holidayLoss - izin - egitim;
    const netHours = netDays * saat;
    const ded: Record<string, number> = {};
    let dsum = 0;
    for (const k of Object.keys(rates) as (keyof typeof rates)[]) { ded[k] = netHours * rates[k]; dsum += ded[k]; }
    const capacity = s && s.isActive === false ? 0 : netHours - dsum;
    const monthlyCap = cal.months.map((m) => (cal.capDays ? capacity * m.capDays / cal.capDays : 0));
    return { saat, izin, egitim, rates, grossHours: cal.weekdays * saat, holidayHours: cal.holidayLoss * saat, leaveHours: izin * saat, trainingHours: egitim * saat,
        netDays, netHours, ded, share: 1 - sum(Object.values(rates)), capacity, monthlyCap };
}

// ------------------------------------------------------------------ otomasyon

export interface AutomationCalc {
    rate: number; open: number; after: number; saving: number; gross: number; dev: number; maint: number; net1: number; next: number;
    scores: Record<string, number>; score: number; priority: string; quadrant: string; gainBand: string; inC: boolean; scenarioSaving: number;
}

const band = (x: number, th: number[]) => { let i = 0; (th || []).forEach((t, k) => { if (x >= t) i = k; }); return i; };

export function automation(rows: ItemCalc[], PI: ParamIndex): void {
    const sys = PI.sys;
    const grpCount: Record<string, number> = {};
    for (const r of rows) {
        const a = r.item.automationDetail || {};
        void a;
        if (r.item.optimizationGroupId) { const k = r.item.optimizationGroupId + '|' + r.item.automationType; grpCount[k] = (grpCount[k] || 0) + 1; }
    }
    for (const r of rows) {
        const a = r.item.automationDetail || {};
        const tp = PI.get('OTOTUR', r.item.automationType);
        const rate = a.kazanimOrani !== null && a.kazanimOrani !== undefined ? Number(a.kazanimOrani) : (tp ? Number(tp.value) : 0);
        const open = r.unit.hz + r.unit.uyg;
        const after = r.unitTotal - open * rate;
        const saving = r.unitTotal - after;
        const gross = saving * r.annual;
        const z = PI.get('ZORLUK', a.zorluk);
        let dev: number;
        if (a.gelistirme !== null && a.gelistirme !== undefined) dev = Number(a.gelistirme);
        else if (saving === 0) dev = 0;
        else {
            const n = r.item.optimizationGroupId ? Math.max(1, grpCount[r.item.optimizationGroupId + '|' + r.item.automationType] || 1) : 1;
            dev = round((z ? Number(z.value.gelistirme) : 40) / n, 1);
        }
        const maint = dev * Number(sys.BAKIM);
        const ve = PI.get('VERIERISIM', a.veriErisim);
        const sc = {
            isYuku: band(r.workload, sys.B_ISYUKU) + 1, siklik: band(r.annual, sys.B_SIKLIK) + 1,
            veri: ve ? Number(ve.value) : 1, uygulanabilirlik: z ? Number(z.value.puan) : 1,
            kazanim: band(gross, sys.B_KAZANIM) + 1, maliyet: 5 - band(dev + maint, sys.B_MALIYET),
        };
        const score = gross === 0 ? 0 : r2(sc.isYuku * sys.W_ISYUKU + sc.siklik * sys.W_SIKLIK + sc.veri * sys.W_VERI + sc.uygulanabilirlik * sys.W_UYGULANABILIRLIK + sc.kazanim * sys.W_KAZANIM + sc.maliyet * sys.W_MALIYET);
        const priority = gross === 0 ? 'Manuel / Kapsam Dışı' : score >= sys.ONC1 ? '1-Öncelikli' : score >= sys.ONC2 ? '2-Orta Vadeli' : '3-Düşük Öncelik';
        const hard = a.zorluk === 'YUKSEK';
        const quadrant = gross === 0 ? 'Manuel' : gross >= sys.KAZ_ORTA ? (hard ? 'Stratejik (yüksek kazanım / zor)' : 'Hızlı kazanım (yüksek kazanım / kolay)') : (hard ? 'Düşük öncelik (düşük kazanım / zor)' : 'Fırsatçı (düşük kazanım / kolay)');
        const gainBand = gross === 0 ? 'Yok' : gross >= sys.KAZ_YUKSEK ? 'Yüksek' : gross >= sys.KAZ_ORTA ? 'Orta' : 'Düşük';
        const inC = a.senaryoC === null || a.senaryoC === undefined ? priority === '1-Öncelikli' : !!a.senaryoC;
        r.auto = { rate, open, after, saving, gross, dev, maint, net1: gross - dev - maint, next: gross - maint, scores: sc, score, priority, quadrant, gainBand, inC, scenarioSaving: inC ? saving : 0 };
    }
}

// ------------------------------------------------------------------ ana hesap

export interface Agg { key: string; name: string; count: number; exec: number; wl: number; first: number; second: number; monthly: number[]; monthlyExec: number[]; controlIds: string[] }

export interface StaffResult {
    userId: string; name: string; isActive: boolean; cap: StaffCapacity; firstWL: number; secondWL: number; total: number; remaining: number; util: number;
    monthly: number[]; monthlyFirst: number[]; monthlySecond: number[]; monthlyUtil: number[]; count1: number; count2: number; teamMember: boolean; areaCodes: string[];
}

export interface MonthlyResult { no: number; name: string; exec: number; wl: number; first: number; second: number; cap: number; util: number; distinct: number }

export interface Warning { level: 'Kritik' | 'Uyarı' | 'Bilgi'; code: string; msg: string }

export interface PlanningResult {
    year: number;
    PI: ParamIndex;
    cal: CalendarResult;
    rowsAll: ItemCalc[];
    rows: ItemCalc[];
    staff: StaffResult[];
    monthly: MonthlyResult[];
    peak: MonthlyResult;
    low: MonthlyResult;
    totals: Record<string, number>;
    unassigned: { controlId: string; role: string; wl: number }[];
    by: Record<string, Record<string, Agg>>;
    warnings: Warning[];
    coverage: CoverageResult;
    autoSum: ReturnType<typeof automationSummary>;
    opt: ReturnType<typeof optimization>;
    donemSonu: ReturnType<typeof altMonthly>;
}

export function compute(input: PlanningInput): PlanningResult {
    const PI = paramIndex(input.params);
    const cal = calendar(input.year, PI, input.holidays);
    const sys = PI.sys;
    const rowsAll = input.items.map((it) => itemCalc(it, PI, cal, input.year));
    const rows = rowsAll.filter((r) => r.item.active !== false);
    automation(rows, PI);

    const staffMap: Record<string, StaffResult> = {};
    const mk = (m: TeamMemberInput, teamMember: boolean): StaffResult => ({
        userId: m.userId, name: m.name, isActive: m.isActive, cap: staffCapacity(teamMember ? m : { ...m, isActive: false }, PI, cal), firstWL: 0, secondWL: 0, total: 0, remaining: 0, util: 0,
        monthly: zeros(), monthlyFirst: zeros(), monthlySecond: zeros(), monthlyUtil: zeros(), count1: 0, count2: 0, teamMember, areaCodes: m.areaCodes || [],
    });
    const staff = input.team.slice().sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((m) => (staffMap[m.userId] = mk(m, true)));
    let unassignedWL = 0;
    const unassigned: PlanningResult['unassigned'] = [];
    for (const r of rows) {
        if (r.item.monthAssignments?.length) {
            const countedFirst = new Set<string>();
            const countedSecond = new Set<string>();
            let missingFirst = 0;
            let missingSecond = 0;
            for (let index = 0; index < 12; index++) {
                const assignment = monthAssignment(r.item, index + 1);
                const first = assignment.assigneeId ? staffMap[assignment.assigneeId] : undefined;
                const second = assignment.secondControllerId ? staffMap[assignment.secondControllerId] : undefined;
                const firstHours = r.monthlyFirst[index];
                const secondHours = r.monthlySecond[index];
                if (first) {
                    first.firstWL += firstHours;
                    first.monthly[index] += firstHours;
                    first.monthlyFirst[index] += firstHours;
                    if (r.counts[index] && !countedFirst.has(first.userId)) { first.count1++; countedFirst.add(first.userId); }
                } else missingFirst += firstHours;
                if (second) {
                    second.secondWL += secondHours;
                    second.monthly[index] += secondHours;
                    second.monthlySecond[index] += secondHours;
                    if (secondHours && !countedSecond.has(second.userId)) { second.count2++; countedSecond.add(second.userId); }
                } else missingSecond += secondHours;
            }
            unassignedWL += missingFirst + missingSecond;
            if (missingFirst) unassigned.push({ controlId: r.item.controlId, role: '1. kontrolcü', wl: missingFirst });
            if (missingSecond) unassigned.push({ controlId: r.item.controlId, role: '2. kontrolcü', wl: missingSecond });
            continue;
        }
        const a = r.item.assigneeId ? staffMap[r.item.assigneeId] : undefined;
        const b = r.item.secondControllerId ? staffMap[r.item.secondControllerId] : undefined;
        if (a) { a.firstWL += r.firstWL; a.monthly = addArr(a.monthly, r.monthlyFirst); a.monthlyFirst = addArr(a.monthlyFirst, r.monthlyFirst); a.count1++; }
        else { unassignedWL += r.firstWL; unassigned.push({ controlId: r.item.controlId, role: r.item.assigneeId ? '1. kontrolcü (ekipte değil)' : '1. kontrolcü', wl: r.firstWL }); }
        if (r.unit.ik > 0) {
            if (b) { b.secondWL += r.secondWL; b.monthly = addArr(b.monthly, r.monthlySecond); b.monthlySecond = addArr(b.monthlySecond, r.monthlySecond); b.count2++; }
            else { unassignedWL += r.secondWL; unassigned.push({ controlId: r.item.controlId, role: r.item.secondControllerId ? '2. kontrolcü (ekipte değil)' : '2. kontrolcü', wl: r.secondWL }); }
        }
    }
    for (const o of staff) {
        o.total = o.firstWL + o.secondWL; o.remaining = o.cap.capacity - o.total;
        o.util = o.cap.capacity ? o.total / o.cap.capacity : (o.total ? Number.POSITIVE_INFINITY : 0);
        o.monthlyUtil = o.monthly.map((w, i) => (o.cap.monthlyCap[i] ? w / o.cap.monthlyCap[i] : 0));
    }
    const activeStaff = staff.filter((o) => o.isActive !== false);
    const capacity = sum(activeStaff, (o) => o.cap.capacity);
    const workload = sum(rows, (r) => r.workload);
    const monthly: MonthlyResult[] = range(12).map((i) => {
        const wl = sum(rows, (r) => r.monthlyWL[i]);
        const cap = cal.capDays ? capacity * cal.months[i].capDays / cal.capDays : 0;
        return { no: i + 1, name: MONTHS_TR[i], exec: sum(rows, (r) => r.counts[i]), wl, first: sum(rows, (r) => r.monthlyFirst[i]), second: sum(rows, (r) => r.monthlySecond[i]),
            cap, util: cap ? wl / cap : 0, distinct: rows.filter((r) => r.counts[i] > 0).length };
    });
    const peak = monthly.reduce((a, b) => (b.util > a.util ? b : a), monthly[0]);
    const low = monthly.reduce((a, b) => (b.util < a.util ? b : a), monthly[0]);
    const agg = (keyf: (r: ItemCalc) => string | null | undefined, nameGroup?: string, names?: Record<string, string>) => {
        const m: Record<string, Agg> = {};
        for (const r of rows) {
            const k = keyf(r) || '(Boş)';
            const o = (m[k] = m[k] || { key: k, name: names?.[k] || (nameGroup ? PI.name(nameGroup, k) : k), count: 0, exec: 0, wl: 0, first: 0, second: 0, monthly: zeros(), monthlyExec: zeros(), controlIds: [] });
            o.count++; o.exec += r.annual; o.wl += r.workload; o.first += r.firstWL; o.second += r.secondWL; o.controlIds.push(r.item.controlId);
            o.monthly = addArr(o.monthly, r.monthlyWL); o.monthlyExec = addArr(o.monthlyExec, r.counts);
        }
        return m;
    };
    const res: PlanningResult = {
        year: input.year, PI, cal, rowsAll, rows, staff, monthly, peak, low,
        totals: {
            all: rowsAll.length, active: rows.length, passive: rowsAll.length - rows.length, exec: sum(rows, (r) => r.annual),
            workload, firstWL: sum(rows, (r) => r.firstWL), secondWL: sum(rows, (r) => r.secondWL), capacity,
            util: capacity ? workload / capacity : 0, remaining: Math.max(0, capacity - workload), gap: Math.max(0, workload - capacity),
            manDays: workload / Number(sys.GUNLUK_SAAT || 8), teamSize: activeStaff.length, unassignedWL,
            unassignedCount: rows.filter((r) => !(r.item.assigneeId && staffMap[r.item.assigneeId])).length,
            assignedWL: workload - unassignedWL,
            dirs: new Set(rows.map((r) => r.item.directorateId).filter(Boolean)).size, gmys: new Set(rows.map((r) => r.item.gmyId).filter(Boolean)).size,
            orgUnits: new Set(rows.map((r) => r.item.orgUnitId).filter(Boolean)).size,
            missing: rows.filter((r) => r.missing.length).length,
        },
        unassigned,
        by: {
            frequency: agg((r) => r.item.frequency, 'SIKLIK'), directorate: agg((r) => r.item.directorateId), gmy: agg((r) => r.item.gmyId), orgUnit: agg((r) => r.item.orgUnitId),
            area: agg((r) => r.item.areaCode, 'ALAN'), subArea: agg((r) => r.item.subAreaCode, 'ALTALAN'), kind: agg((r) => r.item.kindCode, 'TUR'),
            nature: agg((r) => r.item.nature, 'NITELIK'), method: agg((r) => r.item.methodCode, 'YONTEM'), depth: agg((r) => (r.item.technicalDepth ? String(r.item.technicalDepth) : null), 'DERINLIK'),
            priority: agg((r) => r.item.priorityCode, 'ONCELIK'), automation: agg((r) => r.item.automation), potential: agg((r) => r.item.automationPotential, 'POTANSIYEL'),
            automationType: agg((r) => r.item.automationType, 'OTOTUR'), autoPriority: agg((r) => r.auto!.priority), optGroup: agg((r) => r.item.optimizationGroupId),
        },
        warnings: [],
        coverage: undefined as unknown as CoverageResult,
        autoSum: undefined as unknown as ReturnType<typeof automationSummary>,
        opt: [],
        donemSonu: [],
    };
    res.coverage = coverage(res, input.articles || []);
    res.autoSum = automationSummary(res);
    res.opt = optimization(res, input.optGroups || []);
    res.donemSonu = altMonthly(res, 'Dönem Sonu');
    res.warnings = warnings(res);
    return res;
}

export function warnings(res: PlanningResult): Warning[] {
    const w: Warning[] = [];
    const sys = res.PI.sys;
    if (!res.cal.holidaysDefined) w.push({ level: 'Uyarı', code: 'NO_HOLIDAYS', msg: `${res.year} yılı için resmî tatil tanımlı değil; iş günleri tatiller düşülmeden hesaplanıyor. Parametre Yönetimi › Resmî Tatiller ekranından ekleyiniz.` });
    if (res.totals.missing) w.push({ level: 'Uyarı', code: 'MISSING_DATA', msg: `${res.totals.missing} aktif kontrolde eksik veya hatalı planlama verisi var (süre/sıklık/ay).` });
    if (res.totals.unassignedCount) w.push({ level: 'Bilgi', code: 'UNASSIGNED', msg: `${res.totals.unassignedCount} kontrolün birinci kontrolcüsü ekipte atanmamış; bu kontrollerin iş yükü toplamda var, kişi bazlı yüklerde yok.` });
    const wsum = ['W_ISYUKU', 'W_SIKLIK', 'W_VERI', 'W_UYGULANABILIRLIK', 'W_KAZANIM', 'W_MALIYET'].reduce((a, k) => a + Number(sys[k] || 0), 0);
    if (Math.abs(wsum - 1) > 0.0001) w.push({ level: 'Uyarı', code: 'WEIGHTS', msg: 'Otomasyon puanlama ağırlıklarının toplamı %100 değil.' });
    const over = res.staff.filter((o) => o.isActive !== false && o.util > Number(sys.E4));
    if (over.length) w.push({ level: 'Uyarı', code: 'STAFF_OVER', msg: `${over.length} personelin yıllık kapasite kullanımı %${Math.round(Number(sys.E4) * 100)} eşiğini aşıyor.` });
    if (res.totals.capacity && res.totals.util > Number(sys.E4)) w.push({ level: 'Kritik', code: 'TEAM_OVER', msg: `Yıllık iş yükü ekip kapasitesini aşıyor (kullanım %${Math.round(res.totals.util * 100)}, açık ${Math.round(res.totals.gap)} saat).` });
    const overMonths = res.monthly.filter((m) => m.util > Number(sys.E4));
    if (overMonths.length) w.push({ level: 'Uyarı', code: 'MONTH_OVER', msg: `Kapasite aşımı olan aylar: ${overMonths.map((m) => `${m.name} (%${Math.round(m.util * 100)})`).join(', ')}.` });
    if (!res.totals.capacity && res.totals.workload) w.push({ level: 'Uyarı', code: 'NO_TEAM', msg: `${res.year} yılı için ekip/kapasite tanımlı değil.` });
    const sod = res.rows.filter((r) => r.item.assigneeId && r.item.assigneeId === r.item.secondControllerId);
    if (sod.length) w.push({ level: 'Kritik', code: 'SOD', msg: `${sod.length} kontrolde birinci ve ikinci kontrolcü aynı kişi (görevler ayrılığı).` });
    return w;
}

/** Alternatif aylık dağılım (Dönem Sonu kuralı) */
export function altMonthly(res: PlanningResult, rule: 'Dönem Sonu' | 'Dengeli') {
    const out = zeros().map(() => ({ wl: 0, first: 0, second: 0, exec: 0, auto: 0 }));
    for (const r of res.rows) {
        let counts = r.counts;
        if (rule === 'Dönem Sonu' && r.fi && r.fi.tip === 'Periyodik' && r.fi.aralik > 1) {
            counts = zeros(); defaultMonths(r.fi, r.fi.donemSonu).forEach((m) => { counts[m - 1] = 1; });
        }
        counts.forEach((c, i) => { out[i].exec += c; out[i].first += c * r.firstUnit; out[i].second += c * r.unit.ik; out[i].wl += c * r.unitTotal; out[i].auto += c * (r.auto?.scenarioSaving || 0); });
    }
    return out;
}

// ------------------------------------------------------------------ risk / mevzuat kapsamı

export interface CoverageResult {
    regulationLinks: number;
    byRegulation: { regulationId: string; name: string; group: string; count: number; refs: number; articleCount: number; exec: number; wl: number; controlIds: string[] }[];
    byGroup: { group: string; count: number; refs: number; wl: number; controlIds: string[] }[];
    byArticle: { articleId: string; regulationName: string; articleCode: string; count: number; wl: number; controlIds: string[] }[];
    noRegulation: string[];
    noMehaz: string[];
    multiRegulation: string[];
    riskLinks: number;
    byRisk: Record<string, string[]>;
    noRisk: string[];
}

export function coverage(res: PlanningResult, articles: RegulationArticleInput[]): CoverageResult {
    const art: Record<string, RegulationArticleInput> = {};
    articles.forEach((a) => { art[a.id] = a; });
    const byReg: Record<string, any> = {}, byGroup: Record<string, any> = {}, byArt: Record<string, any> = {};
    const perCtl: Record<string, Set<string>> = {};
    let links = 0;
    const byRisk: Record<string, string[]> = {};
    let riskLinks = 0;
    for (const r of res.rows) {
        for (const aid of r.item.regulationArticleIds || []) {
            const a = art[aid];
            if (!a) continue;
            links++;
            (perCtl[r.item.controlId] = perCtl[r.item.controlId] || new Set()).add(a.regulationId);
            const n = (byReg[a.regulationId] = byReg[a.regulationId] || { regulationId: a.regulationId, name: a.regulationName, group: a.group, ctl: new Set(), refs: 0, arts: new Set() });
            n.ctl.add(r.item.controlId); n.refs++; n.arts.add(aid);
            const g = (byGroup[a.group] = byGroup[a.group] || { group: a.group, ctl: new Set(), refs: 0 });
            g.ctl.add(r.item.controlId); g.refs++;
            const m = (byArt[aid] = byArt[aid] || { articleId: aid, regulationName: a.regulationName, articleCode: a.articleCode, ctl: new Set() });
            m.ctl.add(r.item.controlId);
        }
        for (const rid of r.item.riskIds || []) { riskLinks++; (byRisk[rid] = byRisk[rid] || []).push(r.item.controlId); }
    }
    const rowById: Record<string, ItemCalc> = {};
    res.rows.forEach((r) => { rowById[r.item.controlId] = r; });
    const wlOf = (s: Set<string>) => sum([...s], (id) => rowById[id]?.workload || 0);
    const exOf = (s: Set<string>) => sum([...s], (id) => rowById[id]?.annual || 0);
    return {
        regulationLinks: links,
        byRegulation: Object.values(byReg).map((n: any) => ({ regulationId: n.regulationId, name: n.name, group: n.group, count: n.ctl.size, refs: n.refs, articleCount: n.arts.size, exec: exOf(n.ctl), wl: wlOf(n.ctl), controlIds: [...n.ctl] as string[] })),
        byGroup: Object.values(byGroup).map((n: any) => ({ group: n.group, count: n.ctl.size, refs: n.refs, wl: wlOf(n.ctl), controlIds: [...n.ctl] as string[] })),
        byArticle: Object.values(byArt).map((m: any) => ({ articleId: m.articleId, regulationName: m.regulationName, articleCode: m.articleCode, count: m.ctl.size, wl: wlOf(m.ctl), controlIds: [...m.ctl] as string[] })),
        noRegulation: res.rows.filter((r) => !perCtl[r.item.controlId]).map((r) => r.item.controlId),
        noMehaz: res.rows.filter((r) => !r.item.hasMehaz).map((r) => r.item.controlId),
        multiRegulation: Object.entries(perCtl).filter(([, s]) => s.size > 1).map(([id]) => id),
        riskLinks, byRisk,
        noRisk: res.rows.filter((r) => !(r.item.riskIds || []).length).map((r) => r.item.controlId),
    };
}

// ------------------------------------------------------------------ otomasyon özeti ve optimizasyon

export function automationSummary(res: PlanningResult) {
    const s = { byPotential: {} as Record<string, any>, byPriority: {} as Record<string, any>, matrix: {} as Record<string, string[]>,
        gross: 0, net1: 0, next: 0, dev: 0, maint: 0, inC: 0, inCGross: 0, inCNet1: 0, scenarioSaving: 0, ranked: [] as string[] };
    for (const r of res.rows) {
        const a = r.auto!, pot = r.item.automationPotential || '(Boş)';
        const p = (s.byPotential[pot] = s.byPotential[pot] || { count: 0, exec: 0, wl: 0, gross: 0, net1: 0, next: 0 });
        p.count++; p.exec += r.annual; p.wl += r.workload; p.gross += a.gross; p.net1 += a.net1; p.next += a.next;
        const q = (s.byPriority[a.priority] = s.byPriority[a.priority] || { count: 0, gross: 0, dev: 0, maint: 0, net1: 0, inC: 0 });
        q.count++; q.gross += a.gross; q.dev += a.dev; q.maint += a.maint; q.net1 += a.net1; if (a.inC) q.inC++;
        const key = a.gainBand + '|' + ((r.item.automationDetail || {}).zorluk || '');
        (s.matrix[key] = s.matrix[key] || []).push(r.item.controlId);
        s.gross += a.gross; s.net1 += a.net1; s.next += a.next; s.dev += a.dev; s.maint += a.maint;
        if (a.inC) { s.inC++; s.inCGross += a.gross; s.inCNet1 += a.net1; s.scenarioSaving += a.scenarioSaving * r.annual; }
    }
    s.ranked = res.rows.slice().sort((a, b) => b.auto!.score - a.auto!.score || b.auto!.gross - a.auto!.gross).map((r) => r.item.controlId);
    return s;
}

/** Aynı süreyi iki kez düşürmemek için otomasyon kapsamındakilerde ortaklaştırılabilir süre otomasyon sonrası kalan süreden hesaplanır. */
export function optimization(res: PlanningResult, groups: OptGroupInput[]) {
    return groups.filter((g) => g.isActive !== false).map((g) => {
        const mem = res.rows.filter((r) => r.item.optimizationGroupId === g.id);
        const open = sum(mem, (r) => r.annual * (r.unit.hz + r.unit.uyg));
        const openNet = sum(mem, (r) => r.annual * (r.unit.hz + r.unit.uyg) * (1 - (r.auto!.inC ? r.auto!.rate : 0)));
        const sin = Number(g.synergyRate || 0);
        return { id: g.id, code: g.code, name: g.name, synergyRate: sin, count: mem.length, dirs: new Set(mem.map((r) => r.item.directorateId)).size, wl: sum(mem, (r) => r.workload), open, openNet,
            saving: open * sin, savingNet: openNet * sin,
            perItem: mem.map((r) => ({ controlId: r.item.controlId, saving: (r.unit.hz + r.unit.uyg) * sin, savingNet: (r.unit.hz + r.unit.uyg) * (1 - (r.auto!.inC ? r.auto!.rate : 0)) * sin })) };
    });
}

// ------------------------------------------------------------------ senaryo (simülasyon)

export interface ScenarioParams {
    m1?: number; m2?: number; monthRule?: 'Dengeli' | 'Dönem Sonu'; autoInclude?: boolean; autoReal?: number | null; optInclude?: boolean;
    teamSize?: number | null; freqOverrides?: Record<string, string>; monthOverrides?: Record<string, number[]>; extraControls?: Partial<PlanItemInput>[];
    monthLimit?: number | null; GUNLUK_SAAT?: number; IZIN?: number; EGITIM?: number; TOPLANTI?: number; IDARI?: number; DIGER?: number; REZERV?: number;
}

/** Ana veri setini DEĞİŞTİRMEZ — girdinin kopyası üzerinde çalışır. */
export function scenario(input: PlanningInput, sc: ScenarioParams) {
    // API DTO'su gönderilmeyen alanları açıkça undefined bırakır; bunlar varsayılanı ezmesin
    // (aksi halde yalnız sıklık değiştirilen senaryo `undefined[controlId]` ile 500 veriyordu).
    const given = Object.fromEntries(Object.entries(sc || {}).filter(([, v]) => v !== undefined)) as ScenarioParams;
    const p = { m1: 1, m2: 1, monthRule: 'Dengeli', autoInclude: false, autoReal: null, optInclude: false, teamSize: null, freqOverrides: {}, monthOverrides: {}, extraControls: [], ...given } as Required<ScenarioParams> & Record<string, any>;
    const PI0 = paramIndex(input.params);
    const items = input.items.map((x) => ({ ...x, months: [...(x.months || [])] }));
    for (const it of items) {
        if (p.freqOverrides[it.controlId]) {
            it.frequency = p.freqOverrides[it.controlId];
            const fi = freqInfo(PI0, it.frequency);
            if (!p.monthOverrides[it.controlId]) it.months = defaultMonths(fi, it.months && it.months[0]);
        }
        if (p.monthOverrides[it.controlId]) it.months = [...p.monthOverrides[it.controlId]];
    }
    (p.extraControls || []).forEach((x, i) => items.push({ controlId: 'SIM-' + (i + 1), code: 'SİM-' + (i + 1), name: x.name || 'Varsayımsal kontrol', active: true, frequency: 'ANNUAL', months: [12], ...x } as PlanItemInput));
    const base = compute({ ...input, items });
    const { PI, cal } = base;
    const ovr: Record<string, number> = {};
    for (const k of ['GUNLUK_SAAT', 'IZIN', 'EGITIM', 'TOPLANTI', 'IDARI', 'DIGER', 'REZERV']) if (p[k] !== null && p[k] !== undefined && p[k] !== '') ovr[k] = Number(p[k]);
    const perPerson = staffCapacity({}, PI, cal, ovr).capacity;
    const team = p.teamSize === null || p.teamSize === undefined ? base.totals.teamSize : Number(p.teamSize);
    const capacity = team * perPerson;
    const real = p.autoReal === null || p.autoReal === undefined ? Number(PI.sys.OTO_GERCEK) : Number(p.autoReal);
    const alt = p.monthRule === 'Dönem Sonu';
    const optPer: Record<string, number> = {};
    if (p.optInclude) base.opt.forEach((o) => o.perItem.forEach((x) => { optPer[x.controlId] = p.autoInclude ? x.savingNet : x.saving; }));
    const monthly = range(12).map((i) => {
        let first = 0, second = 0, auto = 0, opt = 0, exec = 0;
        for (const r of base.rows) {
            let c = r.counts[i];
            if (alt && r.fi && r.fi.tip === 'Periyodik' && r.fi.aralik > 1) c = defaultMonths(r.fi, r.fi.donemSonu).includes(i + 1) ? 1 : 0;
            exec += c; first += c * r.firstUnit; second += c * r.unit.ik; auto += c * r.auto!.scenarioSaving; opt += c * (optPer[r.item.controlId] || 0);
        }
        const autoSave = p.autoInclude ? real * auto : 0;
        const wl = p.m1 * first + p.m2 * second - autoSave - opt;
        const cap = cal.capDays ? capacity * cal.months[i].capDays / cal.capDays : 0;
        return { no: i + 1, name: MONTHS_TR[i], exec, wl, cap, util: cap ? wl / cap : 0, autoSave, optSave: opt };
    });
    const gross = p.m1 * base.totals.firstWL + p.m2 * base.totals.secondWL;
    const autoSave = sum(monthly, (m) => m.autoSave), optSave = sum(monthly, (m) => m.optSave);
    const net = gross - autoSave - optSave;
    const peak = monthly.reduce((a, b) => (b.util > a.util ? b : a), monthly[0]);
    const limit = p.monthLimit === null || p.monthLimit === undefined ? Number(PI.sys.E3) : Number(p.monthLimit);
    const autoRows = base.rows.filter((r) => r.auto!.inC);
    const current = base.staff.filter((o) => o.isActive !== false).map((o) => {
        const autoP = sum(base.rows.filter((r) => r.item.assigneeId === o.userId), (r) => r.annual * r.auto!.scenarioSaving);
        const wl = p.m1 * o.firstWL + p.m2 * o.secondWL - (p.autoInclude ? real * autoP : 0);
        return { userId: o.userId as string | null, name: o.name, wl, virtual: false };
    });
    const staff = scenarioStaff(current, team, net).map((o) => ({ ...o, util: perPerson ? o.wl / perPerson : 0 }));
    return {
        params: p, base, team, perPerson, capacity, monthly, gross, autoSave, optSave, net, util: capacity ? net / capacity : 0, balance: capacity - net,
        peak, overLimit: monthly.filter((m) => m.util > limit).length, limit, fte: perPerson ? net / perPerson : 0, fteNeedExtra: perPerson ? Math.max(0, net / perPerson - team) : 0,
        ftePeak: peak.util * team, controls: base.totals.active, exec: sum(monthly, (m) => m.exec),
        autoNet1: p.autoInclude ? real * sum(autoRows, (r) => r.auto!.gross) - sum(autoRows, (r) => r.auto!.dev) - sum(autoRows, (r) => r.auto!.maint) : 0, staff,
    };
}

/**
 * Senaryo kişi tablosu senaryodaki ekip büyüklüğünü yansıtır (QA 2026-12: ekip 4'e inince yük hâlâ 6 kişiye
 * bölünüyordu). Kişi yükleri toplamı her zaman senaryonun net iş yüküdür:
 *  - atanmamış iş ve kişiye bağlanamayan düzeltmeler (optimizasyon kazancı vb.) eşit paylaştırılır;
 *  - ekip küçülürse en az yüklü kişiler çıkar, işleri kalanlara eşit dağıtılır;
 *  - ekip büyürse "Ek personel n" satırları eklenir, yük ortalamaya göre dengelenir.
 */
function scenarioStaff(current: { userId: string | null; name: string; wl: number; virtual: boolean }[], team: number, net: number) {
    const n = current.length;
    const size = Math.max(0, Math.floor(team));
    if (size === 0) return [];
    if (n === 0) return range(size).map((i) => ({ userId: null, name: `Ek personel ${i + 1}`, wl: net / size, virtual: true }));
    const remainder = net - sum(current, (o) => o.wl);
    const base = current.map((o) => ({ ...o, wl: o.wl + remainder / n }));
    if (size <= n) {
        const sorted = [...base].sort((a, b) => b.wl - a.wl || a.name.localeCompare(b.name, 'tr'));
        const kept = sorted.slice(0, size);
        const moved = sum(sorted.slice(size), (o) => o.wl);
        const keptIds = new Set(kept.map((o) => o.userId));
        return base.filter((o) => keptIds.has(o.userId)).map((o) => ({ ...o, wl: o.wl + moved / size }));
    }
    const factor = n / size;
    return [
        ...base.map((o) => ({ ...o, wl: o.wl * factor })),
        ...range(size - n).map((i) => ({ userId: null, name: `Ek personel ${i + 1}`, wl: net / size, virtual: true })),
    ];
}

// ------------------------------------------------------------------ öneriler

/** Dengeli ay önerisi: her başlangıç ofseti denenir; Σ(aylık yük / kapasite)² en küçük olan seçilir. Deterministik (eşitlikte en küçük ofset). */
export function suggestMonths(res: PlanningResult, fi: FreqInfo | null, unitTotal: number, extraLoad?: number[]): number[] {
    if (!fi || fi.tip !== 'Periyodik' || fi.aralik === 1) return range(12, 1);
    const base = res.monthly.map((m, i) => m.wl + ((extraLoad && extraLoad[i]) || 0));
    let best: number[] = defaultMonths(fi, 1), bs = Number.POSITIVE_INFINITY;
    for (let s = 1; s <= fi.aralik; s++) {
        const ms = defaultMonths(fi, s);
        const t = base.slice();
        ms.forEach((m) => { t[m - 1] += unitTotal; });
        const score = sum(t.map((w, i) => Math.pow(w / Math.max(1, res.monthly[i].cap), 2)));
        if (score < bs - 1e-12) { bs = score; best = ms; }
    }
    return best;
}

/**
 * Otomatik atama önerisi (yazmaz): iş yükü büyükten küçüğe; aday = aktif ekip üyesi; tercih sırası:
 * kontrol alanı uzmanlığı eşleşmesi → en düşük (yük / kapasite). İkinci kontrolcü birinciden farklı olmalı.
 */
/**
 * `eligible`: kişi bu kontrolde o rolde atanabilir mi (kayıt kapsamı / yetki). Verilmezse herkes uygun sayılır.
 * Uygun aday yoksa öneri mevcut atamayı korur — kayıt sırasında reddedilecek kişi önerilmez (QA 2026-12).
 */
export type AssignmentEligibility = (userId: string, role: 'assignee' | 'secondController', directorateId: string | null | undefined) => boolean;

export function suggestAssignments(res: PlanningResult, mode: 'missing' | 'all', eligible: AssignmentEligibility = () => true) {
    const staff = res.staff.filter((o) => o.isActive !== false && o.teamMember);
    const load: Record<string, number> = {};
    const cap: Record<string, number> = {};
    staff.forEach((o) => { load[o.userId] = mode === 'all' ? 0 : o.total; cap[o.userId] = o.cap.capacity || 1; });
    const target = res.rows
        .filter((r) => mode === 'all' || !r.item.assigneeId || (r.unit.ik > 0 && !r.item.secondControllerId))
        .sort((a, b) => b.workload - a.workload || a.item.code.localeCompare(b.item.code));
    const pick = (exclude: string | null, area: string | null | undefined, role: 'assignee' | 'secondController', dir: string | null | undefined) => {
        const c = staff.filter((o) => o.userId !== exclude && eligible(o.userId, role, dir));
        if (!c.length) return null;
        const match = (o: StaffResult) => Number(!!area && o.areaCodes.includes(area));
        c.sort((a, b) => (match(b) - match(a)) || (load[a.userId] / cap[a.userId] - load[b.userId] / cap[b.userId]) || a.name.localeCompare(b.name, 'tr'));
        return c[0].userId;
    };
    return target.map((r) => {
        const replaceFirst = mode === 'all' || !r.item.assigneeId;
        const picked = replaceFirst ? pick(null, r.item.areaCode, 'assignee', r.item.directorateId) : null;
        const first = picked ?? r.item.assigneeId ?? null;
        if (picked) load[picked] += r.firstWL;
        let second = r.item.secondControllerId || null;
        if (r.unit.ik > 0 && (mode === 'all' || !second || second === first)) {
            const p2 = pick(first, r.item.areaCode, 'secondController', r.item.directorateId);
            if (p2) { second = p2; load[p2] += r.secondWL; } else if (second === first) second = null;
        }
        return { controlId: r.item.controlId, assigneeId: first, secondControllerId: r.unit.ik > 0 ? second : null };
    });
}
