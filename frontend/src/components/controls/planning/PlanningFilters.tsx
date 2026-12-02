'use client';

import { useMemo, useState } from 'react';
import type { PlanRow } from '@/types/planning';
import { usePlanning } from './PlanningContext';

export interface PlanFilter { q: string; dir: string; freq: string; area: string; person: string; scope: 'in' | 'out' | 'all' }
export const EMPTY_FILTER: PlanFilter = { q: '', dir: '', freq: '', area: '', person: '', scope: 'in' };

export function usePlanFilter(initial: Partial<PlanFilter> = {}) {
    const [f, setF] = useState<PlanFilter>({ ...EMPTY_FILTER, ...initial });
    const { data } = usePlanning();
    const rows = useMemo(() => {
        const q = f.q.trim().toLocaleLowerCase('tr-TR');
        return (data?.rows ?? []).filter((r: PlanRow) =>
            (f.scope === 'all' || (f.scope === 'in' ? r.inScope : !r.inScope)) &&
            (!f.dir || r.directorateId === f.dir) && (!f.freq || r.frequency === f.freq) && (!f.area || r.areaCode === f.area) &&
            (!f.person || r.assigneeId === f.person || r.secondControllerId === f.person) &&
            (!q || `${r.code} ${r.controlCode} ${r.name}`.toLocaleLowerCase('tr-TR').includes(q)));
    }, [data, f]);
    return { f, setF, rows };
}

export function PlanFilterBar({ f, setF, showScope = false, count }: { f: PlanFilter; setF: (f: PlanFilter) => void; showScope?: boolean; count?: number }) {
    const { data, names } = usePlanning();
    const dirs = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.directorateId).filter(Boolean) as string[])].map((id) => ({ id, name: names.dir(id) })).sort((a, b) => a.name.localeCompare(b.name, 'tr')), [data, names]);
    const freqs = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.frequency))], [data]);
    const areas = data?.lookups.params.ALAN ?? [];
    const people = data?.staff ?? [];
    const sel = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
    const set = (k: keyof PlanFilter, v: string) => setF({ ...f, [k]: v });
    const active = Object.entries(f).filter(([k, v]) => v && !(k === 'scope' && v === 'in')).length;
    return (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm" role="search">
            <input aria-label="Kontrol ara" value={f.q} onChange={(e) => set('q', e.target.value)} placeholder="Kod veya ad ara…" className={`${sel} w-56`} />
            <select aria-label="Direktörlük" value={f.dir} onChange={(e) => set('dir', e.target.value)} className={sel}>
                <option value="">Tüm direktörlükler</option>{dirs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select aria-label="Periyot" value={f.freq} onChange={(e) => set('freq', e.target.value)} className={sel}>
                <option value="">Tüm periyotlar</option>{freqs.map((c) => <option key={c} value={c}>{names.freq(c)}</option>)}
            </select>
            <select aria-label="Kontrol alanı" value={f.area} onChange={(e) => set('area', e.target.value)} className={sel}>
                <option value="">Tüm kategoriler</option>{areas.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
            </select>
            <select aria-label="Personel" value={f.person} onChange={(e) => set('person', e.target.value)} className={sel}>
                <option value="">Tüm personel</option>{people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
            {showScope && (
                <select aria-label="Kapsam" value={f.scope} onChange={(e) => set('scope', e.target.value)} className={sel}>
                    <option value="in">Plan kapsamındakiler</option><option value="out">Kapsam dışındakiler</option><option value="all">Tümü</option>
                </select>
            )}
            {active > 0 && <button type="button" onClick={() => setF(EMPTY_FILTER)} className="text-sm text-blue-600 hover:underline">Filtreleri temizle</button>}
            {count !== undefined && <span className="ml-auto text-xs text-slate-500">{count} kontrol</span>}
        </div>
    );
}
