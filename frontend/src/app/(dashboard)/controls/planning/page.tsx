'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { KpiCard, KpiGrid } from '@/components/ui';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable, WarningsPanel } from '@/components/controls/planning/PlanningChrome';
import { CHART_COLORS, MSHORT, n0, n1, pct, quarterSum, signed, utilTone } from '@/components/controls/planning/planning-format';

/** Kontrol Yönetimi › Planlama Ana Sayfası ve Yönetici Dashboard — tüm göstergeler backend hesap motorundan. */
export default function PlanningDashboardPage() {
    const { data, year, names } = usePlanning();

    const view = useMemo(() => {
        if (!data) return null;
        const t = data.totals;
        const inventory = data.rows.length;
        const activeInv = data.rows.filter((r) => r.status === 'ACTIVE').length;
        const freq = Object.values(data.by.frequency).map((g) => ({ name: names.freq(g.key), count: g.count, exec: g.exec, wl: Math.round(g.wl) })).sort((a, b) => b.exec - a.exec);
        const monthly = data.monthly.map((m, i) => ({ ay: MSHORT[i], 'İş yükü (s)': Math.round(m.wl), 'Kapasite (s)': Math.round(m.cap), uygulama: m.exec }));
        const qWl = quarterSum(data.monthly.map((m) => m.wl));
        const qCap = quarterSum(data.monthly.map((m) => m.cap));
        const inScope = data.rows.filter((r) => r.inScope);
        const riskCovered = inScope.filter((r) => r.riskIds.length).length;
        const regCovered = inScope.length - data.coverage.noRegulation.length;
        const dirs = Object.values(data.by.directorate).sort((a, b) => b.wl - a.wl).slice(0, 8);
        return { t, inventory, activeInv, freq, monthly, qWl, qCap, inScope, riskCovered, regCovered, dirs };
    }, [data, names]);

    return (
        <>
            <PlanningHeader title="Planlama Ana Sayfası" description={`${year} BT iç kontrol yıllık planı: kapsam, iş yükü, kapasite ve kapsama göstergeleri`} />
            <PlanningGate>
                {data && view && (
                    <div className="space-y-5">
                        <WarningsPanel />
                        <KpiGrid columns={6}>
                            <KpiCard title="Envanterdeki kontrol" value={n0(view.inventory)} subtitle={`${n0(view.activeInv)} aktif · ${n0(view.inventory - view.activeInv)} pasif`} />
                            <KpiCard title={`${year} planındaki kontrol`} value={n0(view.t.active)} variant="primary" subtitle={<Link className="underline" href="/controls/annual-plan">Yıllık plana git</Link>} />
                            <KpiCard title="Yıllık kontrol tekrarı" value={n0(view.t.exec)} subtitle="Benzersiz kontrol sayısından ayrı" />
                            <KpiCard title="Planlanan iş yükü" value={`${n0(view.t.workload)} s`} subtitle={`${n1(view.t.manDays)} adam/gün · 1. ${n0(view.t.firstWL)} s / 2. ${n0(view.t.secondWL)} s`} />
                            <KpiCard title="Ekip kapasitesi" value={`${n0(view.t.capacity)} s`} subtitle={<Link className="underline" href="/controls/planning/team">{n0(view.t.teamSize)} kişi</Link>} />
                            <KpiCard title="Kapasite kullanımı" value={pct(view.t.util)} variant={({ success: 'success', info: 'info', warning: 'warning', critical: 'critical' } as const)[utilTone(view.t.util, data.sys)]}
                                subtitle={view.t.gap > 0 ? `Açık: ${n0(view.t.gap)} s` : `Boş: ${n0(view.t.remaining)} s`} />
                        </KpiGrid>
                        <KpiGrid columns={6}>
                            <KpiCard title="GMY / Direktörlük / Birim" value={`${n0(view.t.gmys)} / ${n0(view.t.dirs)} / ${n0(view.t.orgUnits)}`} subtitle={<Link className="underline" href="/controls/planning/organization">Organizasyonel kapsam</Link>} />
                            <KpiCard title="Risk kapsaması" value={pct(view.inScope.length ? view.riskCovered / view.inScope.length : 0, 0)} subtitle={`${n0(view.riskCovered)} kontrol riskle eşleşik`} />
                            <KpiCard title="Mevzuat kapsaması" value={pct(view.inScope.length ? view.regCovered / view.inScope.length : 0, 0)} subtitle={`${n0(data.coverage.noMehaz.length)} kontrolde mehaz boş`} />
                            <KpiCard title="En yoğun ay" value={data.peak.name} variant={data.peak.util > Number(data.sys.E4) ? 'critical' : 'default'} subtitle={`Kullanım ${pct(data.peak.util, 0)}`} />
                            <KpiCard title="Atanmamış kontrol" value={n0(view.t.unassignedCount)} variant={view.t.unassignedCount ? 'warning' : 'success'} subtitle={`${n0(view.t.unassignedWL)} s kişiye yazılamadı`} />
                            <KpiCard title="Eksik planlama verisi" value={n0(view.t.missing)} variant={view.t.missing ? 'warning' : 'success'} subtitle="Süre / sıklık / ay eksik" />
                        </KpiGrid>

                        <div className="grid gap-5 xl:grid-cols-3">
                            <Card title="Aylık iş yükü ve kapasite (saat)" className="xl:col-span-2">
                                <div className="h-72">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <ComposedChart data={view.monthly}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                            <XAxis dataKey="ay" tick={{ fontSize: 12 }} />
                                            <YAxis tick={{ fontSize: 12 }} />
                                            <Tooltip formatter={(v: any) => n0(Number(v))} />
                                            <Legend />
                                            <Bar dataKey="İş yükü (s)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                                            <Line dataKey="Kapasite (s)" stroke="#dc2626" strokeWidth={2} dot={false} />
                                        </ComposedChart>
                                    </ResponsiveContainer>
                                </div>
                            </Card>
                            <Card title="Periyoda göre kontrol tekrarı">
                                <div className="h-72">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie data={view.freq} dataKey="exec" nameKey="name" innerRadius={50} outerRadius={90} paddingAngle={2}>
                                                {view.freq.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                                            </Pie>
                                            <Tooltip formatter={(v: any, _n, p: any) => [`${n0(Number(v))} uygulama · ${p.payload.count} kontrol`, p.payload.name]} />
                                            <Legend />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            </Card>
                        </div>

                        <div className="grid gap-5 xl:grid-cols-3">
                            <Card title="Çeyreklik iş yükü">
                                <SimpleTable head={['Çeyrek', 'İş yükü (s)', 'Kapasite (s)', 'Kullanım']} rows={[0, 1, 2, 3].map((q) => [
                                    `Ç${q + 1} (${MSHORT[q * 3]}–${MSHORT[q * 3 + 2]})`, n0(view.qWl[q]), n0(view.qCap[q]),
                                    <span key="u" className={view.qCap[q] && view.qWl[q] / view.qCap[q] > Number(data.sys.E4) ? 'font-semibold text-red-600' : ''}>{pct(view.qCap[q] ? view.qWl[q] / view.qCap[q] : 0, 0)}</span>,
                                ])} />
                            </Card>
                            <Card title="Direktörlük bazında iş yükü (ilk 8)" className="xl:col-span-2">
                                <div className="h-64">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={view.dirs.map((d) => ({ ad: names.dir(d.key), 'İş yükü (s)': Math.round(d.wl), kontrol: d.count }))} layout="vertical" margin={{ left: 40 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                            <XAxis type="number" tick={{ fontSize: 12 }} />
                                            <YAxis type="category" dataKey="ad" width={220} tick={{ fontSize: 11 }} />
                                            <Tooltip />
                                            <Bar dataKey="İş yükü (s)" fill="#0d9488" radius={[0, 4, 4, 0]} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </Card>
                        </div>

                        <Card title={data.previous ? `Önceki yıla göre değişim (${data.previous.fromYear} → ${data.previous.toYear})` : 'Önceki yıla göre değişim'}
                            actions={<Link href="/controls/planning/compare" className="text-sm text-blue-600 hover:underline">Ayrıntılı karşılaştırma</Link>}>
                            {data.previous ? (
                                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                                    {[
                                        ['Yeni eklenen kontrol', n0(data.previous.added.length)],
                                        ['Kapsam dışı bırakılan', n0(data.previous.removed.length)],
                                        ['Periyodu değişen', n0(data.previous.freqChanged.length)],
                                        ['Revize edilen (toplam)', n0(data.previous.revisedCount)],
                                        ['Tekrar sayısı farkı', signed(data.previous.delta.exec)],
                                        ['İş yükü farkı (s)', signed(data.previous.delta.workload)],
                                    ].map(([l, v]) => (
                                        <div key={l} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                                            <div className="text-xs text-slate-500">{l}</div>
                                            <div className="text-lg font-semibold text-slate-800">{v}</div>
                                        </div>
                                    ))}
                                </div>
                            ) : <p className="text-sm text-slate-500">{year - 1} yılına ait plan bulunmadığından karşılaştırma yapılamadı.</p>}
                        </Card>
                    </div>
                )}
            </PlanningGate>
        </>
    );
}
