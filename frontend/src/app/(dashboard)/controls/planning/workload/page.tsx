'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, KpiCard, KpiGrid, Tabs } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi from '@/lib/planning-api';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { MSHORT, n0, n1, n2, pct, quarterSum, toneClass, utilTone } from '@/components/controls/planning/planning-format';

const DIMS: [string, string][] = [['area', 'Kontrol kategorisi'], ['frequency', 'Periyot'], ['directorate', 'Direktörlük'], ['orgUnit', 'Birim'], ['kind', 'Kontrol türü'], ['priority', 'Öncelik'], ['depth', 'Teknik derinlik']];

/** İş Yükü Analizi — aylık/çeyreklik/yıllık, kişi ve boyut bazında; alternatif dağıtım ve senaryolar (simülasyon). */
export default function WorkloadPage() {
    const { data, year, names } = usePlanning();
    const [tab, setTab] = useState('analysis');
    const [dim, setDim] = useState('area');
    const sys = data?.sys ?? {};

    const monthly = useMemo(() => (data ? data.monthly.map((m, i) => ({
        ay: MSHORT[i], '1. kontrolcü': Math.round(m.first), '2. kontrolcü': Math.round(m.second), Kapasite: Math.round(m.cap), 'Dönem sonu kuralı': Math.round(data.donemSonu[i].wl),
    })) : []), [data]);
    const dimRows = useMemo(() => (data ? Object.values(data.by[dim] ?? {}).sort((a, b) => b.wl - a.wl) : []), [data, dim]);
    const label = (k: string) => (dim === 'directorate' ? names.dir(k) : dim === 'orgUnit' ? names.unit(k) : dim === 'frequency' ? names.freq(k) : data?.by[dim]?.[k]?.name ?? k);

    return (
        <>
            <PlanningHeader title="İş Yükü Analizi" description="Planlanan tekrar sayısı ile benzersiz kontrol sayısı ayrı; birinci ve ikinci kontrolcü süreleri ayrı hesaplanır" />
            <PlanningGate>
                {data && (
                    <div className="space-y-5">
                        <Tabs activeTab={tab} onChange={setTab} tabs={[{ key: 'analysis', label: 'Analiz' }, { key: 'scenario', label: 'Alternatif senaryolar (simülasyon)' }]} />
                        {tab === 'analysis' && (
                            <>
                                <KpiGrid columns={6}>
                                    <KpiCard title="Benzersiz kontrol" value={n0(data.totals.active)} />
                                    <KpiCard title="Yıllık tekrar" value={n0(data.totals.exec)} subtitle={`Kontrol başına ort. ${n1(data.totals.active ? data.totals.exec / data.totals.active : 0)}`} />
                                    <KpiCard title="Yıllık iş yükü" value={`${n0(data.totals.workload)} s`} subtitle={`${n1(data.totals.manDays)} adam/gün`} variant="primary" />
                                    <KpiCard title="1. kontrolcü" value={`${n0(data.totals.firstWL)} s`} subtitle="Hazırlık + uygulama + değerlendirme" />
                                    <KpiCard title="2. kontrolcü" value={`${n0(data.totals.secondWL)} s`} subtitle="İnceleme" />
                                    <KpiCard title="Kapasite farkı" value={`${n0(data.totals.capacity - data.totals.workload)} s`} variant={data.totals.gap > 0 ? 'critical' : 'success'} subtitle={pct(data.totals.util)} />
                                </KpiGrid>
                                <Card title="Aylık iş yükü, kapasite ve alternatif dağıtım (saat)">
                                    <div className="h-80">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <ComposedChart data={monthly}>
                                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                                <XAxis dataKey="ay" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 12 }} /><Tooltip /><Legend />
                                                <Bar dataKey="1. kontrolcü" stackId="w" fill="#2563eb" /><Bar dataKey="2. kontrolcü" stackId="w" fill="#93c5fd" />
                                                <Line dataKey="Kapasite" stroke="#dc2626" strokeWidth={2} dot={false} />
                                                <Line dataKey="Dönem sonu kuralı" stroke="#f59e0b" strokeDasharray="5 4" strokeWidth={2} dot={false} />
                                            </ComposedChart>
                                        </ResponsiveContainer>
                                    </div>
                                    <p className="mt-2 text-xs text-slate-500">Kesik çizgi: dönemsel kontroller dönem sonu aylarına toplanırsa oluşacak iş yükü (alternatif dağıtım). Yoğun dönem: {data.peak.name} ({pct(data.peak.util, 0)}); en düşük: {data.low.name} ({pct(data.low.util, 0)}).</p>
                                </Card>
                                <div className="grid gap-5 xl:grid-cols-2">
                                    <Card title="Aylık tablo">
                                        <SimpleTable dense head={['Ay', 'Tekrar', 'Farklı kontrol', '1. kontrolcü (s)', '2. kontrolcü (s)', 'Toplam (s)', 'Kapasite (s)', 'Kullanım']}
                                            rows={data.monthly.map((m) => [m.name, n0(m.exec), n0(m.distinct), n0(m.first), n0(m.second), <b key="w">{n0(m.wl)}</b>, n0(m.cap), <span key="u" className={`rounded px-1 ${toneClass[utilTone(m.util, sys)]}`}>{pct(m.util, 0)}</span>])}
                                            footer={['Yıl', n0(data.totals.exec), '', n0(data.totals.firstWL), n0(data.totals.secondWL), n0(data.totals.workload), n0(data.totals.capacity), pct(data.totals.util, 0)]} />
                                        {(() => {
                                            const over = data.monthly.filter((m) => m.util > Number(sys.E4));
                                            return over.length ? <p className="mt-2 text-sm font-medium text-red-700">Kapasite aşımı olan dönemler: {over.map((m) => m.name).join(', ')}</p> : <p className="mt-2 text-sm text-emerald-700">Kapasite aşımı olan ay yok.</p>;
                                        })()}
                                    </Card>
                                    <Card title="Çeyreklik">
                                        {(() => {
                                            const e = quarterSum(data.monthly.map((m) => m.exec)), w = quarterSum(data.monthly.map((m) => m.wl)), c = quarterSum(data.monthly.map((m) => m.cap)), f1 = quarterSum(data.monthly.map((m) => m.first)), f2 = quarterSum(data.monthly.map((m) => m.second));
                                            return <SimpleTable head={['Çeyrek', 'Tekrar', '1. (s)', '2. (s)', 'Toplam (s)', 'Kapasite (s)', 'Kullanım']} rows={[0, 1, 2, 3].map((q) => [`Ç${q + 1}`, n0(e[q]), n0(f1[q]), n0(f2[q]), n0(w[q]), n0(c[q]), <span key="u" className={`rounded px-1 ${toneClass[utilTone(c[q] ? w[q] / c[q] : 0, sys)]}`}>{pct(c[q] ? w[q] / c[q] : 0, 0)}</span>])} />;
                                        })()}
                                    </Card>
                                </div>
                                <Card title="Personel bazlı iş yükü">
                                    <SimpleTable head={['Personel', '1. kontrolcü kontrol', '2. kontrolcü kontrol', '1. (s)', '2. (s)', 'Toplam (s)', 'Kapasite (s)', 'Kullanım']}
                                        rows={data.staff.filter((s) => s.teamMember).map((s) => [s.name, n0(s.count1), n0(s.count2), n0(s.firstWL), n0(s.secondWL), <b key="t">{n0(s.total)}</b>, n0(s.cap.capacity), <span key="u" className={`rounded px-1 ${toneClass[utilTone(s.util, sys)]}`}>{Number.isFinite(s.util) ? pct(s.util, 0) : '—'}</span>])} />
                                </Card>
                                <Card title="Boyut bazlı iş yükü" actions={
                                    <select aria-label="Boyut" value={dim} onChange={(e) => setDim(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1 text-sm">{DIMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}>
                                    <SimpleTable head={['Grup', 'Benzersiz kontrol', 'Yıllık tekrar', '1. (s)', '2. (s)', 'Toplam (s)', 'Pay']}
                                        rows={dimRows.map((g) => [label(g.key), n0(g.count), n0(g.exec), n0(g.first), n0(g.second), <b key="w">{n0(g.wl)}</b>, pct(data.totals.workload ? g.wl / data.totals.workload : 0)])} />
                                </Card>
                            </>
                        )}
                        {tab === 'scenario' && <ScenarioPanel year={year} />}
                    </div>
                )}
            </PlanningGate>
        </>
    );
}

const DEFAULT_SC = { m1: 1, m2: 1, monthRule: 'Dengeli', teamSize: '', DIGER: '', IZIN: '', monthLimit: '' } as Record<string, any>;

/** Senaryo motoru — ana veriyi değiştirmez; hesap backend'de, planın kopyası üzerinde yapılır. */
function ScenarioPanel({ year }: { year: number }) {
    const { data, names } = usePlanning();
    const toast = useToast();
    const [p, setP] = useState<Record<string, any>>(DEFAULT_SC);
    const [res, setRes] = useState<any>(null);
    const [saved, setSaved] = useState<any[]>([]);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const sys = data?.sys ?? {};

    const loadSaved = useCallback(async () => { try { setSaved(await planningApi.scenarios(year)); } catch { setSaved([]); } }, [year]);
    useEffect(() => { void loadSaved(); }, [loadSaved]);

    const body = () => {
        const b: Record<string, unknown> = { m1: Number(p.m1), m2: Number(p.m2), monthRule: p.monthRule };
        for (const k of ['teamSize', 'DIGER', 'IZIN', 'monthLimit']) if (p[k] !== '' && p[k] !== null && p[k] !== undefined) b[k] = ['DIGER', 'monthLimit'].includes(k) ? Number(p[k]) / 100 : Number(p[k]);
        return b;
    };
    const run = async () => { setBusy(true); try { setRes(await planningApi.scenario(year, body())); } catch (e: any) { toast.error('Senaryo hesaplanamadı', e?.message); } finally { setBusy(false); } };
    const save = async () => { if (!name.trim()) return toast.warning('Senaryo adı giriniz'); try { await planningApi.saveScenario(year, name.trim(), body()); setName(''); await loadSaved(); toast.success('Senaryo kaydedildi'); } catch (e: any) { toast.error('Kaydedilemedi', e?.message); } };
    const load = (s: any) => { const q = s.params || {}; setP({ ...DEFAULT_SC, ...q, DIGER: q.DIGER != null ? q.DIGER * 100 : '', monthLimit: q.monthLimit != null ? q.monthLimit * 100 : '' }); setRes(null); };
    const del = async (id: string) => { try { await planningApi.deleteScenario(id); await loadSaved(); } catch (e: any) { toast.error('Silinemedi', e?.message); } };

    const inp = 'w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';
    return (
        <div className="grid gap-5 xl:grid-cols-3">
            <Card title="Senaryo varsayımları">
                <div className="space-y-3 text-sm">
                    <p className="text-xs text-slate-500">Senaryolar ana planı değiştirmez. Boş alanlarda {year} parametreleri kullanılır.</p>
                    <label className="block"><span className="font-medium">Birinci kontrolcü süre çarpanı</span><input type="number" step={0.05} min={0} max={5} value={p.m1} onChange={(e) => setP({ ...p, m1: e.target.value })} className={inp} /></label>
                    <label className="block"><span className="font-medium">İkinci kontrolcü süre çarpanı</span><input type="number" step={0.05} min={0} max={5} value={p.m2} onChange={(e) => setP({ ...p, m2: e.target.value })} className={inp} /></label>
                    <label className="block"><span className="font-medium">Dönemsel ay kuralı</span><select value={p.monthRule} onChange={(e) => setP({ ...p, monthRule: e.target.value })} className={inp}><option value="Dengeli">Plandaki aylar</option><option value="Dönem Sonu">Dönem sonu ayları</option></select></label>
                    <label className="block"><span className="font-medium">Ekip büyüklüğü (kişi)</span><input type="number" min={0} value={p.teamSize} placeholder={`Mevcut: ${data?.totals.teamSize}`} onChange={(e) => setP({ ...p, teamSize: e.target.value })} className={inp} /></label>
                    <label className="block"><span className="font-medium">Yıllık izin (gün)</span><input type="number" min={0} value={p.IZIN} placeholder={`Mevcut: ${sys.IZIN}`} onChange={(e) => setP({ ...p, IZIN: e.target.value })} className={inp} /></label>
                    <label className="block"><span className="font-medium">Diğer planlı faaliyet payı (%)</span><input type="number" min={0} max={100} value={p.DIGER} placeholder={`Mevcut: %${Math.round(Number(sys.DIGER) * 100)}`} onChange={(e) => setP({ ...p, DIGER: e.target.value })} className={inp} /></label>
                    <label className="block"><span className="font-medium">Aylık kullanım sınırı (%)</span><input type="number" min={0} max={200} value={p.monthLimit} placeholder={`Varsayılan: %${Math.round(Number(sys.E3) * 100)}`} onChange={(e) => setP({ ...p, monthLimit: e.target.value })} className={inp} /></label>
                    <div className="flex gap-2"><Button onClick={run} loading={busy}>Hesapla</Button><Button variant="outline" onClick={() => { setP(DEFAULT_SC); setRes(null); }}>Sıfırla</Button></div>
                    <div className="border-t border-slate-100 pt-3">
                        <div className="flex gap-2"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Senaryo adı" className={inp} maxLength={200} /><Button size="sm" variant="outline" onClick={save}>Kaydet</Button></div>
                        <ul className="mt-2 space-y-1">{saved.map((s) => (
                            <li key={s.id} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-xs"><button type="button" className="text-blue-700 hover:underline" onClick={() => load(s)}>{s.name}</button><button type="button" className="text-slate-500 hover:text-red-600" onClick={() => del(s.id)} aria-label={`${s.name} senaryosunu sil`}>Sil</button></li>
                        ))}</ul>
                    </div>
                </div>
            </Card>
            <div className="space-y-5 xl:col-span-2">
                {!res ? <Card><p className="text-sm text-slate-500">Varsayımları belirleyip “Hesapla”ya basınız. Mevcut plan: {n0(data?.totals.workload)} s iş yükü, {n0(data?.totals.capacity)} s kapasite ({pct(data?.totals.util)}).</p></Card> : (
                    <>
                        <KpiGrid columns={4}>
                            <KpiCard title="Senaryo iş yükü" value={`${n0(res.net)} s`} />
                            <KpiCard title="Kapasite" value={`${n0(res.capacity)} s`} subtitle={`${n0(res.team)} kişi × ${n0(res.perPerson)} s`} />
                            <KpiCard title="Kullanım" value={pct(res.util)} variant={({ success: 'success', info: 'info', warning: 'warning', critical: 'critical' } as const)[utilTone(res.util, sys)]} subtitle={`Denge: ${n0(res.balance)} s`} />
                            <KpiCard title="Gereken ek personel" value={n2(res.fteNeedExtra)} subtitle={`Toplam ihtiyaç ${n2(res.fte)} kişi · zirve ayda ${n2(res.ftePeak)}`} variant={res.fteNeedExtra > 0 ? 'warning' : 'success'} />
                        </KpiGrid>
                        <Card title={`Aylık sonuç — sınırı (%${Math.round(res.limit * 100)}) aşan ay: ${res.overLimit}`}>
                            <div className="h-72">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={res.monthly.map((m: any, i: number) => ({ ay: MSHORT[i], 'Senaryo (s)': Math.round(m.wl), 'Mevcut plan (s)': Math.round(res.baseMonthly[i].wl), 'Kapasite (s)': Math.round(m.cap) }))}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="ay" /><YAxis /><Tooltip /><Legend />
                                        <Bar dataKey="Mevcut plan (s)" fill="#cbd5e1" /><Bar dataKey="Senaryo (s)" fill="#2563eb" /><Bar dataKey="Kapasite (s)" fill="#fca5a5" />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </Card>
                        <Card title={`Kişi bazlı (senaryo) — ${res.staff.length} kişi`}>
                            {res.staff.length !== (res.baseTotals?.teamSize ?? res.staff.length) && (
                                <p className="mb-2 text-xs text-slate-500" data-testid="scenario-staff-note">
                                    {res.staff.length < (res.baseTotals?.teamSize ?? 0)
                                        ? `Senaryo ekibi ${res.staff.length} kişi: en az yüklü ${(res.baseTotals?.teamSize ?? 0) - res.staff.length} kişinin işi kalanlara eşit dağıtıldı.`
                                        : `Senaryo ekibi ${res.staff.length} kişi: ek personel eklendi, yük ortalamaya göre dengelendi.`}
                                </p>
                            )}
                            <SimpleTable dense head={['Personel', 'İş yükü (s)', 'Kişi başı kapasiteye oran']} rows={res.staff.map((s: any) => [s.name ?? names.staffName(s.userId), n0(s.wl), pct(s.util, 0)])} />
                        </Card>
                    </>
                )}
            </div>
        </div>
    );
}
