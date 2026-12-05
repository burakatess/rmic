'use client';

import { useMemo, useState } from 'react';
import { Tabs } from '@/components/ui';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { MONTHS, MSHORT, n0, n1, pct, quarterSum, toneClass, utilTone } from '@/components/controls/planning/planning-format';
import type { PlanRow } from '@/types/planning';

/** Takvimin analiz görünümleri (aylık, çeyreklik, personel, organizasyon, periyot, kategori) — salt okunur, kayıtlı plan verisi. */
export function CalendarAnalysisViews({ rows }: { rows: PlanRow[] }) {
    const { data, year, names } = usePlanning();
    const [view, setView] = useState('month');
    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const sys = data?.sys ?? {};

    const grouped = useMemo(() => {
        if (!data) return [];
        const make = (key: (r: PlanRow) => string[], label: (k: string) => string, cap?: (k: string) => number[] | undefined) => {
            const m = new Map<string, { exec: number[]; wl: number[] }>();
            for (const r of rows) for (const k of key(r)) {
                const g = m.get(k) ?? { exec: new Array(12).fill(0), wl: new Array(12).fill(0) };
                r.counts.forEach((c, i) => {
                    g.exec[i] += c;
                    g.wl[i] += view === 'person' ? (k === r.assigneeId ? r.monthlyFirst[i] : 0) + (k === r.secondControllerId ? r.monthlySecond[i] : 0) : r.monthlyWL[i];
                });
                m.set(k, g);
            }
            return [...m.entries()].map(([k, g]) => ({ key: k, label: label(k), ...g, cap: cap?.(k) })).sort((a, b) => a.label.localeCompare(b.label, 'tr'));
        };
        if (view === 'person') return make((r) => [r.assigneeId ?? '—', ...(r.unit.ik > 0 ? [r.secondControllerId ?? '—'] : [])], (k) => names.staffName(k === '—' ? null : k),
            (k) => data.staff.find((s) => s.userId === k)?.cap.monthlyCap);
        if (view === 'dir') return make((r) => [r.directorateId ?? '—'], (k) => names.dir(k));
        if (view === 'freq') return make((r) => [r.frequency], (k) => names.freq(k));
        if (view === 'area') return make((r) => [r.areaCode ?? '—'], (k) => names.param('ALAN', k === '—' ? null : k));
        return [];
    }, [data, rows, view, names]);
    if (!data) return null;
    const totalsRow = (label: string, vals: React.ReactNode[], total: React.ReactNode) => [<b key="l">{label}</b>, ...vals, <b key="t">{total}</b>];

    return (
        <div className="space-y-4">
            <Tabs activeTab={view} onChange={setView} tabs={[
                { key: 'month', label: 'Aylık görünüm' }, { key: 'quarter', label: 'Çeyreklik görünüm' },
                { key: 'person', label: 'Personel bazlı' }, { key: 'dir', label: 'Organizasyon bazlı' }, { key: 'freq', label: 'Periyot bazlı' }, { key: 'area', label: 'Kategori bazlı' },
            ]} />
            <p className="text-xs text-slate-500">Bu görünümlerde kontrol uygulama sayıları gerçek kontrol sıklığını gösterir (günlük kontrol her iş günü sayılır); operasyonel test sayısı planlama tablosundadır.</p>
            {view === 'month' && (() => {
                const mr = rows.filter((r) => r.counts[month - 1] > 0);
                const m = data.monthly[month - 1];
                const c = data.cal.months[month - 1];
                return (
                    <Card title={`${MONTHS[month - 1]} ${year}`} actions={
                        <select aria-label="Ay" value={month} onChange={(e) => setMonth(Number(e.target.value))} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
                            {MONTHS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}
                        </select>}>
                        <div className="mb-3 flex flex-wrap gap-2 text-xs">
                            {[`${n0(m.exec)} uygulama`, `${m.distinct} farklı kontrol`, `${n0(m.wl)} saat`, `Kapasite ${n0(m.cap)} saat`, `${c.work} iş günü`].map((t) => <span key={t} className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{t}</span>)}
                            <span className={`rounded-full px-2.5 py-1 font-semibold ${toneClass[utilTone(m.util, sys)]}`}>Kullanım {pct(m.util)}</span>
                        </div>
                        <SimpleTable maxHeight={520} head={['Kontrol', 'Direktörlük', 'Periyot', 'Bu aydaki uygulama', 'Bu aydaki saat', '1. kontrolcü', '2. kontrolcü']}
                            rows={mr.map((r) => [<span key="c"><b>{r.code}</b> <span className="text-slate-500">{r.name.slice(0, 70)}</span></span>, names.dir(r.directorateId), r.freqName, n0(r.counts[month - 1]), n1(r.monthlyWL[month - 1]), names.staffName(r.assigneeId), r.unit.ik > 0 ? names.staffName(r.secondControllerId) : '—'])}
                            footer={['Toplam', '', '', n0(mr.reduce((a, r) => a + r.counts[month - 1], 0)), n1(mr.reduce((a, r) => a + r.monthlyWL[month - 1], 0)), '', '']} />
                    </Card>
                );
            })()}
            {view === 'quarter' && (() => {
                const qWl = quarterSum(data.monthly.map((m) => m.wl)); const qCap = quarterSum(data.monthly.map((m) => m.cap)); const qEx = quarterSum(data.monthly.map((m) => m.exec));
                return (
                    <Card title="Çeyreklik görünüm">
                        <div className="mb-4 grid gap-3 sm:grid-cols-4">
                            {[0, 1, 2, 3].map((q) => (
                                <div key={q} className={`rounded-lg border px-3 py-2 ${toneClass[utilTone(qCap[q] ? qWl[q] / qCap[q] : 0, sys)]}`}>
                                    <div className="text-xs">Ç{q + 1} ({MSHORT[q * 3]}–{MSHORT[q * 3 + 2]})</div>
                                    <div className="text-lg font-semibold">{n0(qEx[q])} uygulama</div>
                                    <div className="text-xs">{n0(qWl[q])} s · kullanım {pct(qCap[q] ? qWl[q] / qCap[q] : 0, 0)}</div>
                                </div>
                            ))}
                        </div>
                        <SimpleTable maxHeight={520} head={['Kontrol', 'Periyot', 'Ç1 uyg.', 'Ç2 uyg.', 'Ç3 uyg.', 'Ç4 uyg.', 'Ç1 s', 'Ç2 s', 'Ç3 s', 'Ç4 s']}
                            rows={rows.map((r) => { const e = quarterSum(r.counts), w = quarterSum(r.monthlyWL); return [r.code, r.freqName, ...e.map(n0), ...w.map(n1)]; })} />
                    </Card>
                );
            })()}
            {['person', 'dir', 'freq', 'area'].includes(view) && (
                <Card title={{ person: 'Personel bazlı takvim (uygulama / saat / kullanım)', dir: 'Organizasyon (direktörlük) bazlı takvim', freq: 'Periyot bazlı takvim', area: 'Kontrol kategorisi bazlı takvim' }[view]}>
                    <SimpleTable dense head={[view === 'person' ? 'Personel' : 'Grup', ...MSHORT, 'Yıllık']}
                        rows={grouped.map((g) => totalsRow(g.label, g.wl.map((w, i) => {
                            const u = g.cap?.[i] ? w / g.cap[i] : null;
                            return (
                                <span key={i} className={`block rounded px-1 ${u !== null ? toneClass[utilTone(u, sys)] : ''}`} title={u !== null ? `Kullanım ${pct(u)}` : undefined}>
                                    {g.exec[i] ? <>{n0(g.exec[i])}<span className="block text-[10px] text-slate-500">{n0(w)} s{u !== null ? ` · ${pct(u, 0)}` : ''}</span></> : ''}
                                </span>
                            );
                        }), <>{n0(g.exec.reduce((a, b) => a + b, 0))}<span className="block text-[10px] text-slate-500">{n0(g.wl.reduce((a, b) => a + b, 0))} s</span></>))} />
                </Card>
            )}
        </div>
    );
}
