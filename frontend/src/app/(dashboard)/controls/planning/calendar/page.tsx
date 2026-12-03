'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button, Modal, Tabs } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi from '@/lib/planning-api';
import { computeMonthGroup, REFERENCE_MONTH_INTERVAL, usesReferenceMonth } from '@/lib/month-group';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable, WarningsPanel } from '@/components/controls/planning/PlanningChrome';
import { PlanFilterBar, usePlanFilter } from '@/components/controls/planning/PlanningFilters';
import { MONTHS, MSHORT, monthsText, n0, n1, pct, quarterSum, toneClass, utilTone } from '@/components/controls/planning/planning-format';
import type { PlanRow } from '@/types/planning';

const EDITABLE_STATUSES = [null, 'OPEN', 'CHANGES_REQUESTED', 'APPLIED'];

/** Yıllık Kontrol Takvimi — kontrol/ay matrisi, aylık, çeyreklik, personel, direktörlük ve periyot görünümleri; yetkili ay taşıma. */
export default function CalendarPage() {
    const { data, year, names, reload, mode } = usePlanning();
    const toast = useToast();
    const [view, setView] = useState('matrix');
    const [month, setMonth] = useState(1);
    const [move, setMove] = useState<PlanRow | null>(null);
    const [newRef, setNewRef] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);
    const { f, setF, rows } = usePlanFilter();

    const editable = !!data && mode === 'plan' && data.yearInfo.yearStatus !== 'ARCHIVED' && EDITABLE_STATUSES.includes(data.yearInfo.planStatus as any);
    const sys = data?.sys ?? {};
    const capByMonth = data?.monthly.map((m) => m.cap) ?? [];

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

    const openMove = (r: PlanRow) => { setMove(r); setNewRef(r.referenceMonth ?? r.months[0] ?? null); };
    const saveMove = async () => {
        if (!move || !data || newRef == null) return;
        setSaving(true);
        try {
            await planningApi.planDraftItems(year, data.meta.draftRevision, [{ controlId: move.controlId, inScope: true, frequency: move.frequency, referenceMonth: newRef, reason: 'Takvimden ay taşıma' }]);
            toast.success('Takvim güncellendi', `${move.code}: ${monthsText(computeMonthGroup(move.frequency, newRef))}. Kapasite ve iş yükü yeniden hesaplandı.`);
            setMove(null);
            await reload();
        } catch (e: any) {
            toast.error('Takvim güncellenemedi', e?.message);
        } finally { setSaving(false); }
    };

    const totalsRow = (label: string, vals: React.ReactNode[], total: React.ReactNode) => [<b key="l">{label}</b>, ...vals, <b key="t">{total}</b>];

    return (
        <>
            <PlanningHeader title="Yıllık Kontrol Takvimi" description="Planlanan kontrol uygulamaları, aylık yoğunluk ve kapasite aşımı uyarıları" />
            <PlanningGate>
                {data && (
                    <div className="space-y-4">
                        <WarningsPanel max={3} />
                        <Tabs activeTab={view} onChange={setView} tabs={[
                            { key: 'matrix', label: 'Yıllık matris' }, { key: 'month', label: 'Aylık görünüm' }, { key: 'quarter', label: 'Çeyreklik görünüm' },
                            { key: 'person', label: 'Personel bazlı' }, { key: 'dir', label: 'Organizasyon bazlı' }, { key: 'freq', label: 'Periyot bazlı' }, { key: 'area', label: 'Kategori bazlı' },
                        ]} />
                        <PlanFilterBar f={f} setF={setF} count={rows.length} />

                        {view === 'matrix' && (
                            <Card title={`${year} yıllık takvim (Ocak–Aralık)`} actions={<span className="text-xs text-slate-500">{editable ? 'Dönemsel kontrolün aylarını değiştirmek için satırdaki “Taşı” düğmesini kullanınız.' : 'Plan bu durumda düzenlenemez (salt okunur).'}</span>}>
                                <div className="overflow-auto" style={{ maxHeight: '70vh' }}>
                                    <table className="min-w-full text-xs">
                                        <thead className="sticky top-0 z-10 bg-slate-50">
                                            <tr>
                                                <th scope="col" className="px-2 py-2 text-left font-semibold text-slate-600">Kontrol</th>
                                                <th scope="col" className="px-2 py-2 text-left font-semibold text-slate-600">Periyot</th>
                                                {MSHORT.map((m) => <th key={m} scope="col" className="px-1 py-2 text-center font-semibold text-slate-600">{m}</th>)}
                                                <th scope="col" className="px-2 py-2 text-right font-semibold text-slate-600">Yıllık</th>
                                                <th className="px-2 py-2" />
                                            </tr>
                                            {[
                                                ['Planlanan uygulama', data.monthly.map((m) => n0(m.exec)), n0(data.totals.exec)],
                                                ['Planlanan iş yükü (s)', data.monthly.map((m) => n0(m.wl)), n0(data.totals.workload)],
                                                ['Kullanılabilir kapasite (s)', data.monthly.map((m) => n0(m.cap)), n0(data.totals.capacity)],
                                            ].map(([l, vals, t]) => (
                                                <tr key={l as string} className="bg-slate-50">
                                                    <th colSpan={2} className="px-2 py-1 text-left font-medium text-slate-600">{l as string}</th>
                                                    {(vals as string[]).map((v, i) => <td key={i} className="px-1 py-1 text-center tabular-nums text-slate-700">{v}</td>)}
                                                    <td className="px-2 py-1 text-right font-semibold tabular-nums">{t as string}</td><td />
                                                </tr>
                                            ))}
                                            <tr className="bg-slate-50">
                                                <th colSpan={2} className="px-2 py-1 text-left font-medium text-slate-600">Kapasite kullanımı</th>
                                                {data.monthly.map((m, i) => <td key={i} className={`px-1 py-1 text-center font-semibold ${toneClass[utilTone(m.util, sys)]}`} title={MONTHS[i]}>{pct(m.util, 0)}</td>)}
                                                <td className={`px-2 py-1 text-right font-semibold ${toneClass[utilTone(data.totals.util, sys)]}`}>{pct(data.totals.util, 0)}</td><td />
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {rows.map((r) => {
                                                const periodic = usesReferenceMonth(r.frequency) && REFERENCE_MONTH_INTERVAL[r.frequency] > 1;
                                                return (
                                                    <tr key={r.controlId} className="border-b border-slate-100 hover:bg-slate-50/60">
                                                        <td className="max-w-[360px] px-2 py-1.5">
                                                            <Link href={`/controls/${r.controlId}`} className="font-semibold text-blue-700 hover:underline">{r.code}</Link>
                                                            <span className="ml-1 text-slate-500">{names.dir(r.directorateId)}</span>
                                                            <div className="truncate text-slate-500" title={r.name}>{r.name}</div>
                                                        </td>
                                                        <td className="whitespace-nowrap px-2 py-1.5 text-slate-600">{r.freqName}</td>
                                                        {r.counts.map((c, i) => (
                                                            <td key={i} className="px-1 py-1.5 text-center">
                                                                {c > 0 && <span title={`${MONTHS[i]}: ${c} uygulama · ${n1(r.monthlyWL[i])} s`}
                                                                    className={`inline-block min-w-[1.5rem] rounded px-1 py-0.5 font-semibold ${periodic ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-600'} ${capByMonth[i] && data.monthly[i].util > Number(sys.E4) ? 'ring-1 ring-red-400' : ''}`}>{c}</span>}
                                                            </td>
                                                        ))}
                                                        <td className="px-2 py-1.5 text-right tabular-nums"><b>{r.annual}</b><div className="text-slate-500">{n0(r.workload)} s</div></td>
                                                        <td className="px-2 py-1.5">{editable && periodic && r.inScope && <Button size="xs" variant="outline" onClick={() => openMove(r)}>Taşı</Button>}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                <p className="mt-2 text-xs text-slate-500">Mavi: dönemsel kontrolün planlandığı ay (taşınabilir). Gri: günlük/haftalık/aylık kontrollerin aylık adedi (iş günü ve resmî tatile göre). Kırmızı çerçeve: kapasite aşımı olan ay.</p>
                            </Card>
                        )}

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
                                        {[`${n0(m.exec)} uygulama`, `${m.distinct} farklı kontrol`, `${n0(m.wl)} saat`, `Kapasite ${n0(m.cap)} saat`, `${c.work} iş günü (${c.weekdays - c.work} tam gün tatil${c.half ? `, ${c.half * 2} yarım gün` : ''})`].map((t) => <span key={t} className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{t}</span>)}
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
                                {view === 'person' && <p className="mt-2 text-xs text-slate-500">Personel satırında 1. kontrolcü (hazırlık + uygulama + değerlendirme) ve 2. kontrolcü (inceleme) süreleri ilgili kişiye yazılır. Renk: aylık kapasite kullanımı.</p>}
                            </Card>
                        )}
                    </div>
                )}
            </PlanningGate>

            {move && data && (
                <Modal open onClose={() => setMove(null)} title={`${move.code} — uygulama aylarını değiştir`} description={`${move.freqName} · ${year} planı (taslak)`}
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setMove(null)}>Vazgeç</Button><Button onClick={saveMove} loading={saving} disabled={newRef == null}>Taslağa kaydet</Button></div>}>
                    <div className="space-y-3 text-sm">
                        <p className="text-slate-600">Dönemsel kontrolde her periyot penceresinde tek uygulama yapılır; ilk uygulama ayını seçtiğinizde diğer aylar aynı aralıkla belirlenir.</p>
                        <label className="block">
                            <span className="mb-1 block font-medium text-slate-700">İlk uygulama ayı</span>
                            <select value={newRef ?? ''} onChange={(e) => setNewRef(Number(e.target.value))} className="w-full rounded-md border border-slate-300 px-2 py-1.5">
                                {Array.from({ length: REFERENCE_MONTH_INTERVAL[move.frequency] }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{MONTHS[m - 1]} → {monthsText(computeMonthGroup(move.frequency, m))}</option>)}
                            </select>
                        </label>
                        {newRef != null && (
                            <div className="rounded-lg bg-slate-50 px-3 py-2">
                                <div className="mb-1 font-medium text-slate-700">Etki (ay bazında kapasite kullanımı)</div>
                                <div className="grid grid-cols-6 gap-1 text-xs">
                                    {computeMonthGroup(move.frequency, newRef).map((m) => {
                                        const delta = move.months.includes(m) ? 0 : move.unitTotal;
                                        const u = data.monthly[m - 1].cap ? (data.monthly[m - 1].wl + delta) / data.monthly[m - 1].cap : 0;
                                        return <span key={m} className={`rounded px-1.5 py-1 text-center ${toneClass[utilTone(u, sys)]}`}>{MSHORT[m - 1]} {pct(u, 0)}</span>;
                                    })}
                                </div>
                                <p className="mt-2 text-xs text-slate-500">Değişiklik taslağa yazılır; plan onaylanıp uygulandığında dönem görevleri güncellenir (tamamlanmış görevler korunur).</p>
                            </div>
                        )}
                    </div>
                </Modal>
            )}
        </>
    );
}
