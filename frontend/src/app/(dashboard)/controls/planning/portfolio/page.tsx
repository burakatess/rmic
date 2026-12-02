'use client';

import { useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { KpiCard, KpiGrid } from '@/components/ui';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { CHART_COLORS, n0, n1, n2, pct } from '@/components/controls/planning/planning-format';

const DIMENSIONS: [string, string][] = [
    ['area', 'Kontrol kategorisi'], ['subArea', 'Alt kategori'], ['kind', 'Kontrol türü (teknik / operasyonel)'], ['nature', 'Kontrol niteliği'], ['method', 'Kontrol yöntemi'],
    ['frequency', 'Periyot'], ['priority', 'Öncelik'], ['depth', 'Teknik derinlik'],
];
const DURATION_BANDS: [number, number, string][] = [[0, 2, '0–2 s'], [2, 5, '2–5 s'], [5, 10, '5–10 s'], [10, 20, '10–20 s'], [20, 1e9, '20 s üzeri']];

/** Kontrol Portföyü Analizi — sınıflandırma, süre, değişim, kapsama. */
export default function PortfolioPage() {
    const { data, year } = usePlanning();
    return (
        <>
            <PlanningHeader title="Kontrol Portföyü Analizi" description={`${year} planındaki kontrollerin sınıflandırma, süre ve kapsama dağılımı`} />
            <PlanningGate>
                {data && <PortfolioTab />}
            </PlanningGate>
        </>
    );
}

function PortfolioTab() {
    const { data, names } = usePlanning();
    const [dim, setDim] = useState('area');
    const groups = useMemo(() => {
        if (!data) return [];
        const label = (k: string) => (dim === 'frequency' ? names.freq(k) : dim === 'nature' ? names.nature(k === '(Boş)' ? null : k) : data.by[dim]?.[k]?.name ?? k);
        return Object.values(data.by[dim] ?? {}).map((g) => ({ ...g, label: label(g.key) })).sort((a, b) => b.count - a.count);
    }, [data, dim, names]);
    if (!data) return null;
    const rows = data.rows.filter((r) => r.inScope);
    const bands = DURATION_BANDS.map(([lo, hi, l]) => ({ l, rs: rows.filter((r) => r.unitTotal >= lo && r.unitTotal < hi) }));
    const prev = data.previous;
    const inScope = rows.length;
    return (
        <>
            <KpiGrid columns={4}>
                <KpiCard title="Plandaki kontrol" value={n0(inScope)} />
                <KpiCard title="Ortalama birim süre" value={`${n2(inScope ? rows.reduce((a, r) => a + r.unitTotal, 0) / inScope : 0)} s`} />
                <KpiCard title="Risk eşleşmesi olmayan" value={n0(rows.filter((r) => !r.riskIds.length).length)} variant="warning" />
                <KpiCard title="Mevzuat eşleşmesi olmayan" value={n0(data.coverage.noRegulation.length)} variant="warning" />
            </KpiGrid>
            <div className="grid gap-5 xl:grid-cols-3">
                <Card title="Boyut bazlı dağılım" className="xl:col-span-2" actions={<select aria-label="Boyut" value={dim} onChange={(e) => setDim(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1 text-sm">{DIMENSIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}>
                    <SimpleTable maxHeight={420} head={['Grup', 'Kontrol', 'Pay', 'Yıllık tekrar', 'İş yükü (s)', 'İş yükü payı']}
                        rows={groups.map((g) => [g.label, n0(g.count), pct(inScope ? g.count / inScope : 0), n0(g.exec), n1(g.wl), pct(data.totals.workload ? g.wl / data.totals.workload : 0)])} />
                </Card>
                <Card title="Kontrol sayısı dağılımı">
                    <div className="h-80"><ResponsiveContainer width="100%" height="100%"><PieChart>
                        <Pie data={groups.slice(0, 12)} dataKey="count" nameKey="label" outerRadius={100} innerRadius={45}>{groups.slice(0, 12).map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}</Pie>
                        <Tooltip /></PieChart></ResponsiveContainer></div>
                </Card>
            </div>
            <div className="grid gap-5 xl:grid-cols-2">
                <Card title="Kontrol süreleri (uygulama başı toplam süre)">
                    <SimpleTable head={['Süre bandı', 'Kontrol', 'Yıllık tekrar', 'İş yükü (s)']} rows={bands.map((b) => [b.l, n0(b.rs.length), n0(b.rs.reduce((a, r) => a + r.annual, 0)), n1(b.rs.reduce((a, r) => a + r.workload, 0))])} />
                    <p className="mt-2 text-xs text-slate-500">Süre kaynağı: {n0(rows.filter((r) => r.src.uyg === 'Manuel').length)} kontrolde girilen süre, {n0(rows.filter((r) => r.src.uyg === 'Varsayılan').length)} kontrolde teknik derinlik varsayılanı, {n0(rows.filter((r) => r.src.uyg === 'EKSİK').length)} kontrolde eksik.</p>
                </Card>
                <Card title={prev ? `Yeni, güncellenen ve kapsam dışı (${prev.fromYear} → ${prev.toYear})` : 'Yeni, güncellenen ve kapsam dışı'}>
                    {prev ? (
                        <SimpleTable head={['Değişim', 'Kontrol']} rows={[
                            ['Yeni eklenen', n0(prev.added.length)], ['Kapsam dışı bırakılan', n0(prev.removed.length)], ['Periyodu değişen', n0(prev.freqChanged.length)],
                            ['Uygulama ayları değişen', n0(prev.monthsChanged.length)], ['Süresi değişen', n0(prev.durationChanged.length)], ['Organizasyonu değişen', n0(prev.orgChanged.length)], ['Kontrolcüsü değişen', n0(prev.assigneeChanged.length)],
                        ]} />
                    ) : <p className="text-sm text-slate-500">Önceki yıl planı yok.</p>}
                </Card>
            </div>
        </>
    );
}
