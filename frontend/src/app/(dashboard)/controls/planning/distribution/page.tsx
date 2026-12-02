'use client';

import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi from '@/lib/planning-api';
import { REFERENCE_MONTH_INTERVAL } from '@/lib/month-group';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { PlanFilterBar, usePlanFilter } from '@/components/controls/planning/PlanningFilters';
import { CHART_COLORS, MSHORT, monthsText, n0, n1, n2, pct, toneClass, utilTone } from '@/components/controls/planning/planning-format';

interface Suggestion { controlId: string; months: number[]; referenceMonth: number | null }

/** Periyodik Kontrol Dağılımı — periyot bazında tekrar ve iş yükü; deterministik dengeli dağıtım önerisi (ön izlemeli). */
export default function DistributionPage() {
    const { data, year, names, reload, mode } = usePlanning();
    const toast = useToast();
    const { f, setF, rows } = usePlanFilter();
    const [sugg, setSugg] = useState<{ items: Suggestion[]; scenario: any } | null>(null);
    const [busy, setBusy] = useState(false);

    const editable = !!data && mode === 'plan' && data.yearInfo.yearStatus !== 'ARCHIVED' && [null, 'OPEN', 'CHANGES_REQUESTED', 'APPLIED'].includes(data.yearInfo.planStatus as any);
    const byFreq = useMemo(() => {
        if (!data) return [];
        const T = data.totals;
        return Object.values(data.by.frequency).map((g) => {
            const cs = T.active ? g.count / T.active : 0, ws = T.workload ? g.wl / T.workload : 0;
            return { ...g, label: names.freq(g.key), cs, es: T.exec ? g.exec / T.exec : 0, ws, density: cs ? ws / cs : 0, perExec: g.exec ? g.wl / g.exec : 0 };
        }).sort((a, b) => b.wl - a.wl);
    }, [data, names]);

    const stacked = useMemo(() => data ? MSHORT.map((m, i) => Object.fromEntries([['ay', m], ...byFreq.map((g) => [g.label, Math.round(g.monthly[i])])])) : [], [data, byFreq]);
    const dirFreq = useMemo(() => {
        if (!data) return { dirs: [] as string[], freqs: [] as string[], cell: new Map<string, { c: number; w: number }>() };
        const cell = new Map<string, { c: number; w: number }>();
        for (const r of data.rows.filter((x) => x.inScope)) {
            const k = `${r.directorateId}|${r.frequency}`; const v = cell.get(k) ?? { c: 0, w: 0 }; v.c++; v.w += r.workload; cell.set(k, v);
        }
        return { dirs: [...new Set(data.rows.filter((x) => x.inScope).map((r) => r.directorateId ?? ''))], freqs: byFreq.map((g) => g.key), cell };
    }, [data, byFreq]);

    const periodicIds = rows.filter((r) => r.inScope && (REFERENCE_MONTH_INTERVAL[r.frequency] ?? 1) > 1).map((r) => r.controlId);

    const suggest = async () => {
        if (!periodicIds.length) return toast.info('Dağıtılacak dönemsel kontrol yok', 'Filtreye uyan 2/3/4/6 aylık veya yıllık kontrol bulunmuyor.');
        setBusy(true);
        try {
            const items = await planningApi.suggestMonths(year, periodicIds);
            const monthOverrides = Object.fromEntries(items.filter((i) => i.months.length).map((i) => [i.controlId, i.months]));
            const scenario = await planningApi.scenario(year, { monthOverrides });
            setSugg({ items, scenario });
        } catch (e: any) { toast.error('Öneri hesaplanamadı', e?.message); } finally { setBusy(false); }
    };

    const applySugg = async () => {
        if (!sugg || !data) return;
        const byId = new Map(data.rows.map((r) => [r.controlId, r]));
        const changed = sugg.items.filter((i) => i.referenceMonth && byId.get(i.controlId)?.months.join(',') !== i.months.join(','));
        if (!changed.length) { setSugg(null); return toast.info('Değişiklik yok', 'Mevcut dağılım zaten dengeli.'); }
        setBusy(true);
        try {
            await planningApi.planDraftItems(year, data.meta.draftRevision, changed.map((i) => ({ controlId: i.controlId, inScope: true, frequency: byId.get(i.controlId)!.frequency, referenceMonth: i.referenceMonth, reason: 'Otomatik dengeli dağıtım' })));
            toast.success('Dağıtım taslağa yazıldı', `${changed.length} kontrolün uygulama ayları güncellendi. Plan onaylanıp uygulandığında görevler oluşur; tamamlanmış görevler korunur.`);
            setSugg(null); await reload();
        } catch (e: any) { toast.error('Taslak güncellenemedi', e?.message); } finally { setBusy(false); }
    };

    return (
        <>
            <PlanningHeader title="Periyodik Kontrol Dağılımı" description="Kontrol sayısına ve çalışma süresine dayalı dağılım; çalışma günü ve resmî tatillere göre tekrar sayıları"
                actions={editable ? <Button onClick={suggest} loading={busy}>Dengeli dağıtım öner</Button> : undefined} />
            <PlanningGate>
                {data && (
                    <div className="space-y-5">
                        <PlanFilterBar f={f} setF={setF} count={rows.length} />
                        <Card title="Periyot bazında kontrol, tekrar ve iş yükü">
                            <SimpleTable head={['Periyot', 'Benzersiz kontrol', 'Envanter payı', 'Yıllık tekrar', 'Tekrar payı', 'Uygulama başı (s)', 'Yıllık iş yükü (s)', 'İş yükü payı', 'Yoğunluk katsayısı']}
                                rows={byFreq.map((g) => [<b key="l">{g.label}</b>, n0(g.count), pct(g.cs), n0(g.exec), pct(g.es), n2(g.perExec), n1(g.wl), pct(g.ws),
                                    <span key="d" className={g.density > 1 ? 'font-semibold text-amber-700' : ''}>{n2(g.density)}</span>])}
                                footer={['Toplam', n0(data.totals.active), '%100', n0(data.totals.exec), '%100', n2(data.totals.exec ? data.totals.workload / data.totals.exec : 0), n1(data.totals.workload), '%100', '']} />
                            <p className="mt-2 text-xs text-slate-500">Yoğunluk katsayısı = iş yükü payı / envanter payı. 1'in üzerindeyse periyot, envanterdeki payından fazla iş yükü üretir. Günlük kontroller {data.sys.GUNLUK_ESAS === 'TAKVIM_GUNU' ? 'takvim günü' : 'iş günü'}, haftalık kontroller haftanın {['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'][Number(data.sys.HAFTA_GUN)] ?? ''} günü üzerinden sayılır{data.sys.HAFTA_TATIL_ATLA !== false ? ' (tatile denk gelen atlanır)' : ''}.</p>
                        </Card>
                        <Card title="Aylık iş yükü — periyot bazında (saat)">
                            <div className="h-80">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={stacked}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                        <XAxis dataKey="ay" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 12 }} /><Tooltip /><Legend />
                                        {byFreq.map((g, i) => <Bar key={g.key} dataKey={g.label} stackId="s" fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </Card>
                        <Card title="Direktörlük × periyot — kontrol sayısı / iş yükü (saat)">
                            <SimpleTable dense head={['Direktörlük', ...dirFreq.freqs.map((k) => names.freq(k)), 'Toplam']}
                                rows={dirFreq.dirs.map((d) => {
                                    const cells = dirFreq.freqs.map((k) => dirFreq.cell.get(`${d}|${k}`));
                                    const tc = cells.reduce((a, c) => a + (c?.c ?? 0), 0), tw = cells.reduce((a, c) => a + (c?.w ?? 0), 0);
                                    return [names.dir(d || null), ...cells.map((c, i) => c ? <span key={i}>{c.c}<span className="block text-[10px] text-slate-500">{n0(c.w)} s</span></span> : ''), <span key="t"><b>{tc}</b><span className="block text-[10px] text-slate-500">{n0(tw)} s</span></span>];
                                })} />
                        </Card>
                    </div>
                )}
            </PlanningGate>

            {sugg && data && (
                <Modal open size="full" onClose={() => setSugg(null)} title="Otomatik dengeli dağıtım — ön izleme"
                    description="Her dönemsel kontrol için tüm başlangıç ofsetleri denenir; aylık yük/kapasite oranlarının kareleri toplamı en küçük olan seçilir (deterministik, tekrar çalıştırılabilir)."
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setSugg(null)}>Vazgeç</Button><Button onClick={applySugg} loading={busy}>Taslağa uygula</Button></div>}>
                    <div className="space-y-4">
                        <div>
                            <div className="mb-1 text-sm font-medium text-slate-700">Aylık kapasite kullanımı: mevcut → önerilen</div>
                            <div className="grid grid-cols-6 gap-1 text-xs lg:grid-cols-12">
                                {data.monthly.map((m, i) => {
                                    const after = sugg.scenario.monthly[i];
                                    return (
                                        <div key={i} className="rounded border border-slate-200 p-1 text-center">
                                            <div className="font-medium">{MSHORT[i]}</div>
                                            <div className={`rounded ${toneClass[utilTone(m.util, data.sys)]}`}>{pct(m.util, 0)}</div>
                                            <div className={`mt-0.5 rounded ${toneClass[utilTone(after.util, data.sys)]}`}>{pct(after.util, 0)}</div>
                                        </div>
                                    );
                                })}
                            </div>
                            <p className="mt-1 text-xs text-slate-500">En yoğun ay: {data.peak.name} {pct(data.peak.util, 0)} → {sugg.scenario.peak.name} {pct(sugg.scenario.peak.util, 0)}</p>
                        </div>
                        <SimpleTable maxHeight={360} dense head={['Kontrol', 'Periyot', 'Mevcut aylar', 'Önerilen aylar', 'Durum']}
                            rows={sugg.items.map((s) => {
                                const r = data.rows.find((x) => x.controlId === s.controlId)!;
                                const same = r.months.join(',') === s.months.join(',');
                                return [<span key="k"><b>{r.code}</b> <span className="text-slate-500">{r.name.slice(0, 60)}</span></span>, r.freqName, monthsText(r.months), monthsText(s.months), same ? 'Değişmez' : <span key="d" className="font-medium text-blue-700">Değişecek</span>];
                            })} />
                    </div>
                </Modal>
            )}
        </>
    );
}
