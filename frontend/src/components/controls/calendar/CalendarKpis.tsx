'use client';

import { useState } from 'react';
import { MSHORT, n0, pct, toneClass, utilTone } from '@/components/controls/planning/planning-format';
import type { LiveKpis } from './calendar-model';

/** Spec 6.6 — canlı planlama göstergeleri. "Simülasyon" kaydedilmemiş değişiklikleri içerir; kayıtlı plan ayrı gösterilir. */
export function CalendarKpis({ live, saved, sys, unsaved, dirName }: {
    live: LiveKpis; saved: LiveKpis; sys: Record<string, any>; unsaved: number; dirName: (id: string | null) => string;
}) {
    const [open, setOpen] = useState(true);
    const diff = (a: number, b: number) => (unsaved && Math.round(a) !== Math.round(b) ? <span className="ml-1 text-[11px] font-medium text-violet-700">({a > b ? '+' : ''}{n0(a - b)})</span> : null);
    const tiles: { label: string; value: React.ReactNode; hint?: string; tone?: string }[] = [
        { label: 'Planlanan kontrol', value: <>{n0(live.plannedControls)}{diff(live.plannedControls, saved.plannedControls)}</> },
        { label: 'Üretilecek test', value: <>{n0(live.plannedTests)}{diff(live.plannedTests, saved.plannedTests)}</>, hint: 'Günlük/haftalık/aylık kontrolde ayda bir test' },
        { label: 'Tahmini iş yükü', value: <>{n0(live.totalWL)} s{diff(live.totalWL, saved.totalWL)}</>, hint: 'Gerçek kontrol sıklığına göre (günlük kontrol her gün uygulanır)' },
        { label: 'Kapasite kullanımı', value: live.totalCap ? pct(live.util, 0) : 'Ekip yok', tone: live.totalCap ? toneClass[utilTone(live.util, sys)] : 'text-slate-500' },
        { label: 'Kapasite aşımı olan ay', value: live.overMonths.length ? live.overMonths.map(m => MSHORT[m - 1]).join(', ') : 'Yok', tone: live.overMonths.length ? 'text-red-700' : 'text-emerald-700' },
        { label: 'Kontrolcüsü eksik', value: n0(live.unassigned), tone: live.unassigned ? 'text-amber-700' : undefined },
        { label: 'Planlaması tamamlanmamış', value: n0(live.incomplete), tone: live.incomplete ? 'text-amber-700' : undefined },
        { label: 'Testi üretilmemiş', value: n0(live.notGenerated) },
        { label: 'Planlanmamış (envanterde)', value: n0(live.notPlanned) },
    ];
    return (
        <section aria-label="Canlı planlama göstergeleri" className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
                <h2 className="text-sm font-semibold text-slate-800">
                    Canlı planlama ve kapasite simülasyonu
                    {unsaved > 0 && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">Simülasyon · {unsaved} kaydedilmemiş değişiklik</span>}
                </h2>
                <button type="button" onClick={() => setOpen(!open)} className="text-xs text-blue-700 hover:underline">{open ? 'Gizle' : 'Göster'}</button>
            </div>
            {open && (
                <div className="space-y-3 p-4">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9">
                        {tiles.map(tile => (
                            <div key={tile.label} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2" title={tile.hint}>
                                <div className="text-[11px] text-slate-500">{tile.label}</div>
                                <div className={`text-base font-semibold tabular-nums ${tile.tone ?? 'text-slate-900'}`}>{tile.value}</div>
                            </div>
                        ))}
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead><tr className="text-slate-500"><th className="px-2 py-1 text-left font-medium">Aylık</th>{MSHORT.map(m => <th key={m} className="px-1 py-1 text-center font-medium">{m}</th>)}</tr></thead>
                            <tbody>
                                <tr><th className="px-2 py-1 text-left font-medium text-slate-600">Test</th>{live.monthlyTests.map((v, i) => <td key={i} className="px-1 py-1 text-center tabular-nums">{v}{diffCell(v, saved.monthlyTests[i], unsaved)}</td>)}</tr>
                                <tr><th className="px-2 py-1 text-left font-medium text-slate-600">İş yükü (s)</th>{live.monthlyWL.map((v, i) => <td key={i} className="px-1 py-1 text-center tabular-nums">{n0(v)}</td>)}</tr>
                                <tr><th className="px-2 py-1 text-left font-medium text-slate-600">Kapasite (s)</th>{live.monthlyCap.map((v, i) => <td key={i} className="px-1 py-1 text-center tabular-nums text-slate-500">{n0(v)}</td>)}</tr>
                                <tr><th className="px-2 py-1 text-left font-medium text-slate-600">Kullanım</th>{live.monthlyUtil.map((v, i) => <td key={i} className={`px-1 py-1 text-center font-semibold ${live.monthlyCap[i] ? toneClass[utilTone(v, sys)] : 'text-slate-400'}`}>{live.monthlyCap[i] ? pct(v, 0) : '—'}</td>)}</tr>
                            </tbody>
                        </table>
                    </div>
                    <div className="grid gap-3 lg:grid-cols-2">
                        <div>
                            <div className="mb-1 text-xs font-semibold text-slate-700">Kontrolcü bazlı iş yükü</div>
                            {live.byPerson.length === 0 ? <p className="text-xs text-slate-500">Atanmış kontrolcü yok.</p> : (
                                <ul className="max-h-40 space-y-1 overflow-auto text-xs">
                                    {live.byPerson.map(person => (
                                        <li key={person.userId} className="flex items-center gap-2">
                                            <span className="w-40 truncate">{person.name}</span>
                                            <span className="h-2 flex-1 overflow-hidden rounded bg-slate-100"><span className={`block h-2 ${person.util > 1 ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${Math.min(100, person.cap ? person.util * 100 : 0)}%` }} /></span>
                                            <span className="w-28 text-right tabular-nums">{n0(person.wl)} / {person.cap ? n0(person.cap) : '—'} s</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <div>
                            <div className="mb-1 text-xs font-semibold text-slate-700">Direktörlük bazlı kontrol yoğunluğu</div>
                            <ul className="max-h-40 space-y-1 overflow-auto text-xs">
                                {live.byDirectorate.map(dir => (
                                    <li key={dir.id} className="flex justify-between gap-2"><span className="truncate">{dirName(dir.id === '—' ? null : dir.id)}</span><span className="tabular-nums text-slate-600">{dir.tests} test · {n0(dir.wl)} s</span></li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
}

function diffCell(live: number, saved: number, unsaved: number) {
    if (!unsaved || live === saved) return null;
    return <span className="block text-[10px] text-violet-700">{live > saved ? '+' : ''}{live - saved}</span>;
}
