import type { PlanningAnalysis, PlanRow } from '@/types/planning';

export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const MSHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const nf0 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const n0 = (v: unknown) => (ok(v) ? nf0.format(Math.round(v)) : '–');
export const n1 = (v: unknown) => (ok(v) ? nf1.format(v) : '–');
export const n2 = (v: unknown) => (ok(v) ? nf2.format(v) : '–');
export const pct = (v: unknown, d = 1) => (ok(v) ? `%${(v * 100).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d })}` : '–');
export const signed = (v: number, f: (x: number) => string = n0) => (v > 0 ? `+${f(v)}` : f(v));

/** Kapasite kullanım sınıfı — eşikler yılın SYS parametrelerinden (E1..E4). */
export function utilTone(util: number, sys: Record<string, any>): 'success' | 'info' | 'warning' | 'critical' {
    if (util > Number(sys.E4 ?? 1)) return 'critical';
    if (util > Number(sys.E3 ?? 0.9)) return 'warning';
    if (util > Number(sys.E2 ?? 0.8)) return 'info';
    return 'success';
}
export const toneClass: Record<string, string> = {
    success: 'bg-emerald-50 text-emerald-700', info: 'bg-blue-50 text-blue-700', warning: 'bg-amber-50 text-amber-700', critical: 'bg-red-50 text-red-700',
};
export function utilLabel(util: number, sys: Record<string, any>) {
    if (util > Number(sys.E4 ?? 1)) return 'Kapasite aşımı';
    if (util > Number(sys.E3 ?? 0.9)) return 'Kritik yoğunluk';
    if (util > Number(sys.E2 ?? 0.8)) return 'Yüksek';
    if (util > Number(sys.E1 ?? 0.6)) return 'Dengeli';
    return 'Düşük';
}

/** Lookups'tan ad çözümleyiciler. */
export function namers(a: PlanningAnalysis | null) {
    const dirs = new Map((a?.lookups.directorates ?? []).map((d) => [d.id, d.name]));
    const gmys = new Map((a?.lookups.gmys ?? []).map((d) => [d.id, d.name]));
    const units = new Map((a?.lookups.orgUnits ?? []).map((d) => [d.id, d.name]));
    const risks = new Map((a?.lookups.risks ?? []).map((r) => [r.id, r]));
    const param = (g: string, code: string | number | null | undefined) =>
        code === null || code === undefined || code === '' ? '—' : (a?.lookups.params[g] ?? []).find((p) => String(p.code) === String(code))?.name ?? String(code);
    const staffName = (id: string | null | undefined) => {
        if (!id) return 'Atanmamış';
        const s = a?.staff.find((x) => x.userId === id);
        return s?.name ?? a?.lookups.users[id]?.name ?? 'Bilinmeyen kullanıcı';
    };
    return {
        dir: (id: string | null | undefined) => (id ? dirs.get(id) ?? '—' : '—'),
        gmy: (id: string | null | undefined) => (id ? gmys.get(id) ?? '—' : '—'),
        unit: (id: string | null | undefined) => (id ? units.get(id) ?? '—' : '—'),
        risk: (id: string) => risks.get(id),
        param, staffName,
        freq: (code: string) => a?.lookups.frequencyLabels[code] ?? param('SIKLIK', code),
        nature: (code: string | null) => (code ? a?.lookups.natureLabels[code] ?? code : '—'),
        automation: (code: string | null) => (code ? a?.lookups.automationLabels[code] ?? code : '—'),
    };
}

export const monthsText = (ms: number[]) => (ms?.length ? ms.map((m) => MSHORT[m - 1]).join(', ') : '—');

export function rowsById(a: PlanningAnalysis | null): Map<string, PlanRow> {
    return new Map((a?.rows ?? []).map((r) => [r.controlId, r]));
}

/** Çeyrek toplamları (0..3). */
export const quarterSum = (arr: number[]) => [0, 1, 2, 3].map((q) => arr[q * 3] + arr[q * 3 + 1] + arr[q * 3 + 2]);

export const CHART_COLORS = ['#2563eb', '#0d9488', '#f59e0b', '#7c3aed', '#db2777', '#16a34a', '#ea580c', '#0891b2', '#64748b', '#a16207', '#4f46e5', '#be123c'];
