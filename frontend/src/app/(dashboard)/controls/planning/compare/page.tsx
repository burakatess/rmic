'use client';

import { useCallback, useEffect, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, LoadingState, ErrorState } from '@/components/ui';
import planningApi from '@/lib/planning-api';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { CHART_COLORS, MSHORT, monthsText, n0, n1, n2, pct, signed } from '@/components/controls/planning/planning-format';

const METRICS: [string, string, 'n0' | 'n1' | 'n2' | 'pct'][] = [
    ['active', 'Plandaki benzersiz kontrol', 'n0'], ['passive', 'Plan dışı / pasif kontrol', 'n0'], ['exec', 'Yıllık kontrol tekrarı', 'n0'],
    ['workload', 'Yıllık iş yükü (s)', 'n0'], ['firstWL', '1. kontrolcü (s)', 'n0'], ['secondWL', '2. kontrolcü (s)', 'n0'], ['manDays', 'Adam/gün', 'n1'],
    ['teamSize', 'Ekip büyüklüğü', 'n0'], ['capacity', 'Ekip kapasitesi (s)', 'n0'], ['util', 'Kapasite kullanımı', 'pct'], ['peakUtil', 'En yoğun ay kullanımı', 'pct'],
    ['gmys', 'GMY', 'n0'], ['dirs', 'Direktörlük', 'n0'], ['orgUnits', 'Birim', 'n0'], ['riskCovered', 'Riskle eşleşik kontrol', 'n0'], ['regulationCovered', 'Mevzuatla eşleşik kontrol', 'n0'],
    ['avgDepth', 'Ortalama teknik derinlik', 'n2'], ['unassigned', 'Atanmamış kontrol', 'n0'],
];
const fmt = { n0, n1, n2, pct: (v: number) => pct(v) };

/** Yıllar Arası Karşılaştırma — kalıcı kontrol kimliği (Control.id) üzerinden; ada göre eşleştirme yapılmaz. */
export default function ComparePage() {
    const { year, years, names } = usePlanning();
    const [sel, setSel] = useState<number[]>([year - 1, year]);
    const [selectedControl, setSelectedControl] = useState("");
    const [res, setRes] = useState<any>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const options = [...new Set([...years.map((y) => y.year), year - 1, year])].sort((a, b) => a - b);

    const run = useCallback(async () => {
        if (sel.length < 2) return;
        setLoading(true); setError(null);
        try { setRes(await planningApi.compare(sel)); } catch (e: any) { setError(e?.message || 'Karşılaştırma yapılamadı'); setRes(null); } finally { setLoading(false); }
    }, [sel]);
    useEffect(() => { setSel([year - 1, year]); }, [year]);
    useEffect(() => { void run(); }, [run]);

    const name = (id: string) => res?.controls[id] ? `${res.controls[id].code} — ${String(res.controls[id].name).slice(0, 60)}` : id;

    return (
        <>
            <PlanningHeader title="Yıllar Arası Karşılaştırma" description="Onaylanıp uygulanmış yıllar kendi donmuş verisiyle (parametre, envanter) karşılaştırılır" showMode={false} />
            <Card className="mb-5" title="Karşılaştırılacak yıllar (en az 2, en fazla 5)">
                <div className="flex flex-wrap items-center gap-3">
                    {options.map((y) => (
                        <label key={y} className="flex items-center gap-1.5 text-sm">
                            <input type="checkbox" checked={sel.includes(y)} onChange={(e) => setSel(e.target.checked ? [...sel, y].sort() : sel.filter((x) => x !== y))} disabled={!sel.includes(y) && sel.length >= 5} /> {y}
                        </label>
                    ))}
                    <Button size="sm" variant="outline" onClick={run} disabled={sel.length < 2}>Yenile</Button>
                </div>
            </Card>
            {loading && <LoadingState message="Yıllar hesaplanıyor…" />}
            {error && <ErrorState description={error} onRetry={run} />}
            {res && !loading && (
                <div className="space-y-5">
                    <Card title="Gösterge karşılaştırması">
                        <SimpleTable head={['Gösterge', ...res.metrics.map((m: any) => <span key={m.year}>{m.year}<span className="block text-[10px] font-normal text-slate-500">{m.mode === 'approved' ? 'onaylı revizyon' : 'etkin plan'}</span></span>), ...res.metrics.slice(1).map((m: any, i: number) => `Fark ${res.metrics[i].year}→${m.year}`)]}
                            rows={METRICS.map(([k, l, f]) => [l, ...res.metrics.map((m: any) => fmt[f](m[k])), ...res.metrics.slice(1).map((m: any, i: number) => {
                                const d = m[k] - res.metrics[i][k];
                                return <span key={i} className={d > 0 ? 'text-emerald-700' : d < 0 ? 'text-red-700' : 'text-slate-400'}>{f === 'pct' ? `${d > 0 ? '+' : ''}${(d * 100).toFixed(1)} puan` : signed(d, fmt[f])}</span>;
                            })])} />
                    </Card>
                    <div className="grid gap-5 xl:grid-cols-2">
                        <Card title="Aylık iş yükü (saat)">
                            <div className="h-72"><ResponsiveContainer width="100%" height="100%">
                                <LineChart data={MSHORT.map((m, i) => Object.fromEntries([['ay', m], ...res.metrics.map((x: any) => [String(x.year), Math.round(x.monthlyWL[i])])]))}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="ay" /><YAxis /><Tooltip /><Legend />
                                    {res.metrics.map((x: any, i: number) => <Line key={x.year} dataKey={String(x.year)} stroke={CHART_COLORS[i]} strokeWidth={2} dot={false} />)}
                                </LineChart>
                            </ResponsiveContainer></div>
                        </Card>
                        <Card title="Periyot bazında kontrol / tekrar">
                            <SimpleTable dense head={['Periyot', ...res.metrics.flatMap((m: any) => [`${m.year} kontrol`, `${m.year} tekrar`])]}
                                rows={[...new Set(res.metrics.flatMap((m: any) => Object.keys(m.byFrequency)))].map((k: any) => [k, ...res.metrics.flatMap((m: any) => [n0(m.byFrequency[k]?.count ?? 0), n0(m.byFrequency[k]?.exec ?? 0)])])} />
                        </Card>
                    </div>
                    <Card title="Kontrol geçmişi">
                        <label className="mb-3 block text-sm">Kontrol
                            <select className="ml-2 max-w-full rounded-md border border-slate-300 bg-white px-2 py-1" value={selectedControl}
                                onChange={event => setSelectedControl(event.target.value)}>
                                <option value="">Kontrol seçin</option>
                                {Object.keys(res.controls).map(id => <option key={id} value={id}>{name(id)}</option>)}
                            </select>
                        </label>
                        {selectedControl && <SimpleTable dense head={['Yıl', 'Tanım', 'Periyot', 'Direktörlük / birim', '1. kontrolcü', '2. kontrolcü', 'Planlanan test', 'Tamamlanan test', 'Bulgulu sonuç', 'Bulgu', 'Tahmini saat', 'Gerçekleşen saat', 'Risk / mevzuat']}
                            rows={res.years.map((entryYear: number) => {
                                const row = res.details[entryYear]?.[selectedControl];
                                return row ? [entryYear, row.description || row.name, names.freq(row.frequency),
                                    `${names.dir(row.directorateId)} / ${names.unit(row.orgUnitId)}`, names.staffName(row.assigneeId), names.staffName(row.secondControllerId),
                                    row.plannedTests, row.completedTests,
                                    row.resultsWithFindings, row.findings, n1(row.estimatedHours), row.actualHours == null ? '—' : n1(row.actualHours), `${row.riskCount} / ${row.regulationCount}`]
                                    : [entryYear, ...Array(12).fill('—')];
                            })} />}
                    </Card>
                    {res.pairs.map((p: any) => (
                        <Card key={`${p.fromYear}-${p.toYear}`} title={`${p.fromYear} → ${p.toYear}: kontrol bazında değişiklikler (kalıcı kimlik üzerinden)`}>
                            <div className="grid gap-4 xl:grid-cols-2">
                                <div><h3 className="mb-1 text-sm font-semibold">Yeni eklenen ({p.added.length})</h3><SimpleTable dense maxHeight={220} head={['Kontrol']} rows={p.added.map((id: string) => [name(id)])} /></div>
                                <div><h3 className="mb-1 text-sm font-semibold">Kapsam dışı bırakılan ({p.removed.length})</h3><SimpleTable dense maxHeight={220} head={['Kontrol']} rows={p.removed.map((id: string) => [name(id)])} /></div>
                                <div><h3 className="mb-1 text-sm font-semibold">Periyot değişiklikleri ({p.freqChanged.length})</h3><SimpleTable dense maxHeight={220} head={['Kontrol', 'Önce', 'Sonra', 'Tekrar']} rows={p.freqChanged.map((x: any) => [name(x.controlId), x.from, x.to, `${x.execFrom} → ${x.execTo}`])} /></div>
                                <div><h3 className="mb-1 text-sm font-semibold">Süre değişiklikleri ({p.durationChanged.length})</h3><SimpleTable dense maxHeight={220} head={['Kontrol', 'Önce (s)', 'Sonra (s)']} rows={p.durationChanged.map((x: any) => [name(x.controlId), n2(x.from), n2(x.to)])} /></div>
                                <div><h3 className="mb-1 text-sm font-semibold">Uygulama ayı değişiklikleri ({p.monthsChanged.length})</h3><SimpleTable dense maxHeight={220} head={['Kontrol', 'Önce', 'Sonra']} rows={p.monthsChanged.map((x: any) => [name(x.controlId), monthsText(x.from), monthsText(x.to)])} /></div>
                                <div><h3 className="mb-1 text-sm font-semibold">Organizasyon / kontrolcü değişiklikleri</h3><p className="text-sm text-slate-600">{p.orgChanged.length} kontrolde direktörlük/birim, {p.assigneeChanged.length} kontrolde kontrolcü ataması değişti. Toplam revize edilen: <b>{p.revisedCount}</b>.</p></div>
                            </div>
                        </Card>
                    ))}
                </div>
            )}
        </>
    );
}
