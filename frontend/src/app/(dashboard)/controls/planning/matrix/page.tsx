'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { KpiCard, KpiGrid, Tabs } from '@/components/ui';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { n0, n1, pct } from '@/components/controls/planning/planning-format';

/**
 * Risk ve Mevzuat Matrisi — mevcut Risk Envanteri (ControlRiskMapping) ve mevzuat maddeleri (ControlRegulation)
 * üzerinden; yeni risk envanteri oluşturulmaz. Eşleştirme düzenleme mevcut Kontrol-Risk Eşleştirme ekranındadır.
 */
export default function MatrixPage() {
    const { data, year, names } = usePlanning();
    const [tab, setTab] = useState('risk');
    const [q, setQ] = useState('');

    const m = useMemo(() => {
        if (!data) return null;
        const inScope = data.rows.filter((r) => r.inScope);
        const byId = new Map(data.rows.map((r) => [r.controlId, r]));
        const riskRows = data.lookups.risks.map((r) => {
            const all = data.rows.filter((c) => c.riskIds.includes(r.id));
            const planned = all.filter((c) => c.inScope);
            return { r, all, planned, exec: planned.reduce((a, c) => a + c.annual, 0), wl: planned.reduce((a, c) => a + c.workload, 0) };
        });
        const levels = ['KRİTİK', 'YÜKSEK', 'ORTA', 'DÜŞÜK'];
        const byLevel = levels.map((l) => { const rs = riskRows.filter((x) => (x.r.dogalRiskSeviyesi || '').toLocaleUpperCase('tr-TR') === l); return { l, total: rs.length, covered: rs.filter((x) => x.planned.length).length }; });
        return { inScope, byId, riskRows, byLevel, unmappedRisks: riskRows.filter((x) => !x.planned.length), noRisk: inScope.filter((c) => !c.riskIds.length), multiRisk: inScope.filter((c) => c.riskIds.length > 1) };
    }, [data]);

    const filt = (s: string) => !q || s.toLocaleLowerCase('tr-TR').includes(q.toLocaleLowerCase('tr-TR'));

    return (
        <>
            <PlanningHeader title="Risk ve Mevzuat Matrisi" description="Risk Envanteri ve mevzuat maddeleriyle kontrol eşleştirmeleri, yıllık plan kapsamı ve boşluklar"
                actions={<Link href="/controls/mapping" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">Eşleştirmeleri düzenle</Link>} />
            <PlanningGate>
                {data && m && (
                    <div className="space-y-5">
                        <KpiGrid columns={6}>
                            <KpiCard title="Risk eşleşmeli kontrol" value={n0(m.inScope.length - m.noRisk.length)} subtitle={pct(m.inScope.length ? (m.inScope.length - m.noRisk.length) / m.inScope.length : 0, 0)} />
                            <KpiCard title="Riski olmayan kontrol" value={n0(m.noRisk.length)} variant={m.noRisk.length ? 'warning' : 'success'} />
                            <KpiCard title="Planda kontrolü olmayan risk" value={n0(m.unmappedRisks.length)} variant={m.unmappedRisks.length ? 'critical' : 'success'} subtitle={`${n0(data.lookups.risks.length)} riskten`} />
                            <KpiCard title="Mevzuat eşleşmeli kontrol" value={n0(m.inScope.length - data.coverage.noRegulation.length)} subtitle={`${n0(data.coverage.regulationLinks)} madde ilişkisi`} />
                            <KpiCard title="Mevzuatı olmayan kontrol" value={n0(data.coverage.noRegulation.length)} variant={data.coverage.noRegulation.length ? 'warning' : 'success'} />
                            <KpiCard title="Mehaz bilgisi boş" value={n0(data.coverage.noMehaz.length)} />
                        </KpiGrid>
                        <Tabs activeTab={tab} onChange={setTab} tabs={[{ key: 'risk', label: 'Risk × kontrol' }, { key: 'reg', label: 'Mevzuat kapsamı' }, { key: 'gaps', label: 'Boşluklar' }]} />
                        <input aria-label="Ara" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Risk, mevzuat veya kontrol ara…" className="w-72 rounded-md border border-slate-300 px-2 py-1.5 text-sm" />

                        {tab === 'risk' && (
                            <>
                                <Card title="Risk seviyesine göre yıllık plan kapsamı">
                                    <SimpleTable head={['Doğal risk seviyesi', 'Risk', 'Planda kontrolü olan', 'Kapsama']} rows={m.byLevel.filter((x) => x.total).map((x) => [x.l, n0(x.total), n0(x.covered), pct(x.total ? x.covered / x.total : 0, 0)])} />
                                </Card>
                                <Card title={`Risk bazlı kontrol eşleştirmeleri (${year})`}>
                                    <SimpleTable maxHeight={560} head={['Risk', 'Seviye', 'Eşleşik kontrol', 'Plandaki kontrol', 'Yıllık tekrar', 'İş yükü (s)', 'Kontroller']}
                                        rows={m.riskRows.filter((x) => filt(`${x.r.riskId} ${x.r.name}`)).sort((a, b) => a.planned.length - b.planned.length).map((x) => [
                                            <span key="r"><b>{x.r.riskId}</b> <span className="text-slate-600">{x.r.name}</span></span>, x.r.dogalRiskSeviyesi ?? '—', n0(x.all.length),
                                            <span key="p" className={x.planned.length ? '' : 'font-semibold text-red-600'}>{n0(x.planned.length)}</span>, n0(x.exec), n1(x.wl),
                                            <span key="c" className="text-xs">{x.planned.map((c) => c.code).join(', ') || '—'}</span>])} />
                                </Card>
                                <Card title={`Birden fazla riski kapsayan kontroller (${m.multiRisk.length})`}>
                                    <SimpleTable dense head={['Kontrol', 'Risk sayısı', 'Riskler']} rows={m.multiRisk.filter((c) => filt(`${c.code} ${c.name}`)).map((c) => [`${c.code} — ${c.name.slice(0, 70)}`, n0(c.riskIds.length), c.riskIds.map((id) => names.risk(id)?.riskId ?? '?').join(', ')])} />
                                </Card>
                            </>
                        )}

                        {tab === 'reg' && (
                            <>
                                <div className="grid gap-5 xl:grid-cols-2">
                                    <Card title="Mevzuat grubu bazında">
                                        <SimpleTable head={['Grup', 'Kontrol', 'Referans', 'İş yükü (s)']} rows={data.coverage.byGroup.map((g) => [g.group, n0(g.count), n0(g.refs), n1(g.wl)])} />
                                    </Card>
                                    <Card title="Mevzuat bazında">
                                        <SimpleTable maxHeight={360} head={['Mevzuat', 'Grup', 'Kontrol', 'Madde', 'Yıllık tekrar', 'İş yükü (s)']} rows={data.coverage.byRegulation.filter((r) => filt(r.name)).map((r) => [r.name, r.group, n0(r.count), n0(r.articleCount), n0(r.exec), n1(r.wl)])} />
                                    </Card>
                                </div>
                                <Card title="Madde bazında kontrol kapsamı">
                                    <SimpleTable maxHeight={520} dense head={['Mevzuat', 'Madde', 'Kontrol', 'İş yükü (s)', 'Kontroller']}
                                        rows={data.coverage.byArticle.filter((a) => filt(`${a.regulationName} ${a.articleCode}`)).sort((a, b) => b.count - a.count).map((a) => [a.regulationName, a.articleCode, n0(a.count), n1(a.wl), <span key="c" className="text-xs">{a.controlIds.map((id) => m.byId.get(id)?.code).join(', ')}</span>])} />
                                </Card>
                            </>
                        )}

                        {tab === 'gaps' && (
                            <div className="grid gap-5 xl:grid-cols-2">
                                <Card title={`Planda kontrolü olmayan riskler (${m.unmappedRisks.length})`}>
                                    <SimpleTable maxHeight={480} dense head={['Risk', 'Seviye']} rows={m.unmappedRisks.filter((x) => filt(`${x.r.riskId} ${x.r.name}`)).map((x) => [`${x.r.riskId} — ${x.r.name}`, x.r.dogalRiskSeviyesi ?? '—'])} />
                                </Card>
                                <Card title={`Riskle ilişkilendirilmemiş kontroller (${m.noRisk.length})`}>
                                    <SimpleTable maxHeight={480} dense head={['Kontrol', 'Direktörlük']} rows={m.noRisk.filter((c) => filt(`${c.code} ${c.name}`)).map((c) => [`${c.code} — ${c.name.slice(0, 70)}`, names.dir(c.directorateId)])} />
                                </Card>
                                <Card title={`Mevzuatla ilişkilendirilmemiş kontroller (${data.coverage.noRegulation.length})`}>
                                    <SimpleTable maxHeight={480} dense head={['Kontrol', 'Mehaz']} rows={data.coverage.noRegulation.map((id) => m.byId.get(id)!).filter((c) => c && filt(`${c.code} ${c.name}`)).map((c) => [`${c.code} — ${c.name.slice(0, 70)}`, c.hasMehaz ? 'Var (yapılandırılmamış)' : 'Yok'])} />
                                </Card>
                                <Card title="Yıllara göre kapsam değişimi">
                                    <p className="text-sm text-slate-600">Risk ve mevzuat kapsamının yıllar arası değişimi <Link className="text-blue-700 underline" href="/controls/planning/compare">Yıllar Arası Karşılaştırma</Link> ekranında gösterilir (uygulanmış yıllarda o yılın donmuş eşleştirmeleri kullanılır).</p>
                                </Card>
                            </div>
                        )}
                    </div>
                )}
            </PlanningGate>
        </>
    );
}
