'use client';

import { useEffect, useMemo, useState } from 'react';
import api from '@/lib/api';
import { CONTROL_NATURE_LABELS } from '@/lib/control-labels';
import { readPlanningYear } from './PlanningContext';

/** Kontrol kaydının BTİK planlama nitelikleri (backend ControlPlanningFieldsDto ile aynı alan adları). */
export const PLANNING_FIELD_KEYS = [
    'areaCode', 'subAreaCode', 'kindCode', 'methodCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours',
    'secondReviewRequired', 'orgUnitId', 'planningNote',
] as const;

export type PlanningValues = Partial<Record<(typeof PLANNING_FIELD_KEYS)[number] | 'changeNote' | 'nature', any>>;

/** Kontrol verisinden form değerleri. */
export function planningValuesFrom(c: Record<string, any> | null | undefined): PlanningValues {
    const out: PlanningValues = {};
    for (const k of PLANNING_FIELD_KEYS) out[k] = c?.[k] ?? null;
    if (c?.nature) out.nature = c.nature;
    return out;
}

/** API gövdesi: boş metinler null'a, sayılar sayıya çevrilir. */
export function planningPayload(v: PlanningValues): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of PLANNING_FIELD_KEYS) {
        let x = v[k];
        if (x === '' || x === undefined) x = null;
        if (['technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours'].includes(k) && x !== null) x = Number(String(x).replace(',', '.'));
        out[k] = x;
    }
    if (v.nature) out.nature = v.nature;
    if (v.changeNote) out.changeNote = v.changeNote;
    return out;
}

interface Options { year: number; sourceYear: number | null; params: { group: string; code: string; name: string; parentCode?: string | null; isActive?: boolean; value?: any }[]; orgUnits: { id: string; name: string; directorateId: string; isActive: boolean }[] }

const field = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none bg-white';
const lbl = 'block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5';

/**
 * Kontrol formu › Planlama nitelikleri: sınıflandırma, teknik derinlik ve süreler, ikinci kontrolcü ihtiyacı,
 * birim ve geçerlilik tarihleri. Kod listeleri seçili planlama yılının parametre setinden gelir.
 */
export function ControlPlanningFields({ value, onChange, directorateId, frequency, showChangeNote = false }: {
    value: PlanningValues; onChange: (v: PlanningValues) => void; directorateId?: string | null; frequency?: string; showChangeNote?: boolean;
}) {
    const [opt, setOpt] = useState<Options | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        const year = readPlanningYear(typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null);
        // Promise zinciri: istemci hazır değilse (ör. testlerde sahte API) form çalışmaya devam eder, yalnız uyarı gösterilir.
        Promise.resolve().then(() => api.request<Options>(`/controls/planning-guide/options?year=${year}`)).then(setOpt).catch((e) => setError(e?.message || 'Seçenekler yüklenemedi'));
    }, []);
    const set = (k: keyof PlanningValues, v: any) => onChange({ ...value, [k]: v });
    const GROUP_FIELD: Record<string, keyof PlanningValues> = { ALAN: 'areaCode', ALTALAN: 'subAreaCode', TUR: 'kindCode', YONTEM: 'methodCode' };
    const list = (g: string) => (opt?.params ?? []).filter((p) => p.group === g && (p.isActive !== false || (GROUP_FIELD[g] && p.code === value[GROUP_FIELD[g]])));
    const subAreas = list('ALTALAN').filter((p) => !value.areaCode || !p.parentCode || p.parentCode === value.areaCode);
    const units = (opt?.orgUnits ?? []).filter((u) => (!directorateId || u.directorateId === directorateId) && (u.isActive || u.id === value.orgUnitId));

    // Varsayılan süre önizlemesi: derinlik süresi × sıklık çarpanı (kayıtta değil, backend hesaplar)
    const defaults = useMemo(() => {
        const d = (opt?.params ?? []).find((p) => p.group === 'DERINLIK' && String(p.code) === String(value.technicalDepth));
        const f = (opt?.params ?? []).find((p) => p.group === 'SIKLIK' && p.code === frequency);
        if (!d?.value) return null;
        const k = Number(f?.value?.carpan ?? 1);
        const r = (x: number) => Math.round(x * k * 100) / 100;
        return { hz: r(d.value.hz), uyg: r(d.value.uyg), deg: r(d.value.deg), ik: f?.value?.ikinci === false ? 0 : r(d.value.ik) };
    }, [opt, value.technicalDepth, frequency]);

    if (error) return <p className="text-sm text-red-600">{error}</p>;
    if (!opt) return <p className="text-sm text-slate-500">Planlama seçenekleri yükleniyor…</p>;
    const sel = (k: keyof PlanningValues, g: string, label: string, items = list(g)) => (
        <label className="block"><span className={lbl}>{label}</span>
            <select className={field} value={value[k] ?? ''} onChange={(e) => set(k, e.target.value || null)}>
                <option value="">— Seçiniz —</option>{items.map((p) => <option key={p.code} value={p.code}>{p.name}{p.isActive === false ? ' (pasif)' : ''}</option>)}
            </select></label>
    );
    const num = (k: keyof PlanningValues, label: string, ph?: number | null) => (
        <label className="block"><span className={lbl}>{label}</span>
            <input type="number" min={0} max={500} step={0.25} className={field} value={value[k] ?? ''} placeholder={ph != null ? `Varsayılan: ${ph}` : 'Boş: derinlikten'} onChange={(e) => set(k, e.target.value === '' ? null : e.target.value)} /></label>
    );

    return (
        <div className="space-y-5">
            <p className="text-[11px] text-slate-500">Kodlar {opt.year} planlama parametrelerinden gelir{opt.sourceYear && opt.sourceYear !== opt.year ? ` (${opt.sourceYear} seti)` : ''}. Envanterdeki değerler varsayılandır; yıla özel değerler Yıllık Plan’da değiştirilebilir. Uygulanmış yılların planı bu değişikliklerden sessizce etkilenmez.</p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {sel('areaCode', 'ALAN', 'Kontrol kategorisi (alan)')}
                {sel('subAreaCode', 'ALTALAN', 'Alt kategori', subAreas)}
                {sel('kindCode', 'TUR', 'Kontrol türü (teknik / operasyonel)')}
                {sel('methodCode', 'YONTEM', 'Kontrol yöntemi')}
                <label className="block"><span className={lbl}>Kontrol Niteliği</span>
                    <select className={field} value={value.nature ?? 'PREVENTIVE'} onChange={e => set('nature', e.target.value)}>
                        {Object.entries(CONTROL_NATURE_LABELS).map(([code, label]) => (
                            <option key={code} value={code}>{list('NITELIK').find(option => option.code === code)?.name ?? label}</option>
                        ))}
                    </select>
                </label>
                <label className="block"><span className={lbl}>Birim (direktörlük altı)</span>
                    <select className={field} value={value.orgUnitId ?? ''} onChange={(e) => set('orgUnitId', e.target.value || null)}><option value="">—</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-6">
                <label className="block md:col-span-2"><span className={lbl}>Teknik derinlik</span>
                    <select className={field} value={value.technicalDepth ?? ''} onChange={(e) => set('technicalDepth', e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{list('DERINLIK').map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></label>
                {num('prepHours', 'Hazırlık (s)', defaults?.hz)}
                {num('execHours', 'Uygulama (s)', defaults?.uyg)}
                {num('evalHours', 'Değerlendirme (s)', defaults?.deg)}
                {num('secondReviewHours', '2. kontrolcü (s)', defaults?.ik)}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <label className="block"><span className={lbl}>İkinci kontrolcü ihtiyacı</span>
                    <select className={field} value={value.secondReviewRequired === null || value.secondReviewRequired === undefined ? '' : value.secondReviewRequired ? '1' : '0'} onChange={(e) => set('secondReviewRequired', e.target.value === '' ? null : e.target.value === '1')}>
                        <option value="">Periyot varsayılanı</option><option value="1">Gerekli</option><option value="0">Gerekli değil</option></select></label>
                <p className="text-xs text-slate-600 md:col-span-2">
                    Kontrol silinene kadar envanterde kalır; hangi yıl uygulanacağı Yıllık BT İç Kontrol Planı'nda belirlenir.
                </p>
            </div>
            <label className="block"><span className={lbl}>Planlama notu</span><textarea rows={2} maxLength={1000} className={field} value={value.planningNote ?? ''} onChange={(e) => set('planningNote', e.target.value)} /></label>
            {showChangeNote && <label className="block"><span className={lbl}>Değişiklik gerekçesi (sürüm notu)</span><input className={field} maxLength={1000} value={value.changeNote ?? ''} placeholder="Örn. 2027 için süre revizyonu" onChange={(e) => set('changeNote', e.target.value)} /></label>}
        </div>
    );
}
