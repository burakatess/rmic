'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, ConfirmDialog, KpiCard, KpiGrid, Tabs } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi from '@/lib/planning-api';
import { downloadAnalysis, downloadCalendar, downloadDictionary, downloadImportReport, downloadTemplate, parseImportFile, ParsedImport } from '@/lib/planning-excel';
import { MONTH_LABELS_TR } from '@/lib/month-group';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { n0, signed } from '@/components/controls/planning/planning-format';

const STEPS = ['Dosya yükleme', 'Dosya ve alan doğrulama', 'Referans ve mükerrer kontrolü', 'Değişiklik ön izlemesi', 'Onay', 'Sonuç raporu'];
const ACTION_LABEL: Record<string, string> = { add: 'Yeni', update: 'Güncelleme', nochange: 'Değişiklik yok', deactivate: 'Pasife alma', activate: 'Aktifleştirme', include: 'Plana ekle', exclude: 'Plan dışı', error: 'Hatalı' };
const ACTION_CLASS: Record<string, string> = { add: 'text-emerald-700', update: 'text-blue-700', include: 'text-emerald-700', exclude: 'text-amber-700', deactivate: 'text-amber-700', activate: 'text-blue-700', error: 'font-semibold text-red-700', nochange: 'text-slate-400' };
const FREQ_LABEL: Record<string, string> = { DAILY: 'Günlük', WEEKLY: 'Haftalık', MONTHLY: 'Aylık', BIMONTHLY: '2 Aylık', QUARTERLY: '3 Aylık', FOUR_MONTHLY: '4 Aylık', SEMI_ANNUAL: '6 Aylık', ANNUAL: 'Yıllık', AD_HOC: 'Arızi' };
const NATURE_LABEL: Record<string, string> = { PREVENTIVE: 'Önleyici', DETECTIVE: 'Tespit edici', CORRECTIVE: 'Düzeltici' };
const trDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('tr-TR') : '');

/** Import ve Export Merkezi — 6 adımlı import sihirbazı, import geçmişi ve dışa aktarımlar. */
export default function ImportExportPage() {
    const { year } = usePlanning();
    return <ImportExportContent key={year} />;
}

function ImportExportContent() {
    const { data, year, names, reload } = usePlanning();
    const toast = useToast();
    const [tab, setTab] = useState('import');
    const [kind, setKind] = useState<'CONTROL_INVENTORY' | 'ANNUAL_PLAN'>('CONTROL_INVENTORY');
    const [step, setStep] = useState(0);
    const [file, setFile] = useState<File | null>(null);
    const [parsed, setParsed] = useState<ParsedImport | null>(null);
    const [preview, setPreview] = useState<any>(null);
    const [result, setResult] = useState<any>(null);
    const [mode, setMode] = useState<'all' | 'valid'>('all');
    const [only, setOnly] = useState<'all' | 'error' | 'change'>('all');
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const [jobs, setJobs] = useState<any[]>([]);

    const loadJobs = useCallback(async () => { try { setJobs(await planningApi.importJobs()); } catch { setJobs([]); } }, []);
    useEffect(() => { if (tab === 'history') void loadJobs(); }, [tab, loadJobs]);
    const reset = () => { setStep(0); setFile(null); setParsed(null); setPreview(null); setResult(null); setMode('all'); };

    const limits = { maxMb: Number(data?.sys.MAX_IMPORT_MB ?? 10), maxRows: Number(data?.sys.MAX_IMPORT_ROWS ?? 3000) };
    // Envanter importunda da seçili yıl gönderilir: parametre kodları ve planlama etkisi bu yıla göre hesaplanır.
    const body = (selectedFile: File, workbook: ParsedImport, dryRun: boolean, importMode = mode) => ({
        kind, year, fileName: selectedFile.name, fileHash: workbook.fileHash,
        templateVersion: workbook.templateVersion ?? undefined, rows: workbook.rows, links: workbook.links, mode: importMode, dryRun,
    });

    const onFile = async (f: File | null) => {
        reset(); setFile(f);
        if (!f) return;
        setBusy(true);
        try {
            const p = await parseImportFile(f, limits);
            setStep(1);
            if (!p.errors.length && !p.rows.length) p.errors.push('Kontrol Girişi sayfasına en az bir satır doldurun.');
            setParsed(p);
            if (p.errors.length) return;
            if (p.kind && p.kind !== kind) { toast.warning('Şablon türü farklı', `Dosya “${p.kind === 'ANNUAL_PLAN' ? 'Yıllık Plan' : 'Kontrol Envanteri'}” şablonudur; tür seçimini kontrol ediniz.`); return; }
            if (kind === 'ANNUAL_PLAN' && p.year && p.year !== year) { toast.warning('Yıl uyuşmuyor', `Şablon ${p.year} yılı için; seçili planlama yılı ${year}.`); }
            const pv = await planningApi.importRows(body(f, p, true, 'all'));
            setPreview(pv); setStep(pv.templateIssues?.some((i: any) => i.level === 'Kritik') ? 1 : 3);
        } catch (e: any) { toast.error('Dosya doğrulanamadı', e?.message); } finally { setBusy(false); }
    };

    const revalidate = async (m: 'all' | 'valid') => {
        setMode(m);
        if (!parsed || !file) return;
        setBusy(true);
        try { setPreview(await planningApi.importRows(body(file, parsed, true, m))); } catch (e: any) { toast.error('Doğrulama başarısız', e?.message); } finally { setBusy(false); }
    };

    const apply = async () => {
        if (!file || !parsed) return;
        setConfirm(false); setBusy(true);
        try {
            const r = await planningApi.importRows(body(file, parsed, false));
            setResult(r); setStep(5);
            if (r.applied) { toast.success('Aktarım tamamlandı', `İşlem no: ${r.jobId}`); await reload(); } else toast.info('Yazılacak değişiklik yok', r.message);
        } catch (e: any) {
            setResult({ applied: false, error: e?.message, rows: preview?.rows ?? [], summary: preview?.summary }); setStep(5);
            toast.error('Aktarım yapılmadı', `${e?.message} — Hiçbir kayıt değiştirilmedi.`);
        } finally { setBusy(false); }
    };

    const shown = useMemo(() => (preview?.rows ?? []).filter((r: any) => only === 'all' || (only === 'error' ? r.action === 'error' || r.issues.length : !['nochange', 'error'].includes(r.action))), [preview, only]);

    const template = async (k: 'CONTROL_INVENTORY' | 'ANNUAL_PLAN', withData: boolean) => {
        setBusy(true);
        try {
            const ref = await planningApi.templateReference(year);
            let prefill: Record<string, unknown>[] | undefined;
            let links: Record<string, unknown>[] | undefined;
            if (withData && k === 'CONTROL_INVENTORY') {
                const inv = await planningApi.inventoryExport(year);
                const pn = (g: string, c: string | null) => (c ? ref.params.find((p: any) => p.group === g && p.code === c)?.name ?? c : '');
                prefill = inv.map((c) => ({
                    'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlCode, 'Kontrol Adı': c.name, 'Kontrol Tanımı': c.description, 'GMY': c.gmy, 'Direktörlük': c.directorate, 'Birim': c.orgUnit,
                    'Kontrol Alanı': pn('ALAN', c.areaCode), 'Kontrol Alt Alanı': pn('ALTALAN', c.subAreaCode), 'Kontrol Türü': pn('TUR', c.kindCode), 'Kontrol Niteliği': NATURE_LABEL[c.nature] ?? '', 'Kontrol Yöntemi': pn('YONTEM', c.methodCode),
                    'Kontrol Sıklığı': FREQ_LABEL[c.frequency] ?? c.frequency, 'Teknik Derinlik': c.technicalDepth ?? '',
                    'Hazırlık Süresi (Saat)': c.prepHours ?? '', 'Uygulama Süresi (Saat)': c.execHours ?? '', 'Değerlendirme Süresi (Saat)': c.evalHours ?? '', 'İkinci Kontrolcü Süresi (Saat)': c.secondReviewHours ?? '',
                    'İkinci Kontrolcü Gerekli': c.secondReviewRequired == null ? '' : c.secondReviewRequired ? 'Evet' : 'Hayır',
                    'Planlanan Aylar': (c.months ?? []).map((m: string) => MONTH_LABELS_TR.indexOf(m) + 1).filter((m: number) => m > 0).join(','),
                    'Test Adımları': c.testSteps ?? '', 'İletişim Kişisi': c.contactPerson, 'Kontrolör Notu': c.notes ?? '',
                    'Mehaz': c.mehaz ?? '', 'Planlama Notu': c.planningNote ?? '',
                }));
                links = inv.flatMap(control => [
                    ...control.risks.map((risk: { code: string; mappingType: string }) => ({
                        'Kontrol Kodu': control.controlCode, 'İlişki Türü': 'Risk',
                        'Mevzuat Kodu veya Risk Kodu': risk.code, 'Risk Eşleştirme Türü': risk.mappingType,
                    })),
                    ...control.regulations.map((regulation: { code: string; article: string }) => ({
                        'Kontrol Kodu': control.controlCode, 'İlişki Türü': 'Mevzuat',
                        'Mevzuat Kodu veya Risk Kodu': regulation.code, 'Madde No': regulation.article,
                    })),
                ]);
            }
            if (withData && k === 'ANNUAL_PLAN' && data) {
                prefill = data.rows.filter((r) => r.inScope).map((r) => ({
                    'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': r.code, 'Kontrol Sıklığı': FREQ_LABEL[r.frequency] ?? r.frequency, 'Planlanan Aylar': r.months.join(','),
                    'Teknik Derinlik': (r.yearOverrides.technicalDepth as number) ?? '',
                    'Birinci Kontrolcü': r.assigneeId ? data.lookups.users[r.assigneeId]?.email ?? '' : '', 'İkinci Kontrolcü': r.secondControllerId ? data.lookups.users[r.secondControllerId]?.email ?? '' : '',
                    'Geçerlilik Başlangıcı': trDate(r.plannedStartDate), 'Geçerlilik Bitişi': trDate(r.plannedEndDate), 'Planlama Notu': r.planningNote ?? '',
                }));
            }
            await downloadTemplate(k, ref, prefill, links);
        } catch (e: any) { toast.error('Dosya oluşturulamadı', e?.message); } finally { setBusy(false); }
    };

    const critical = (preview?.templateIssues ?? []).filter((i: any) => i.level === 'Kritik');
    const s = preview?.summary;

    return (
        <>
            <PlanningHeader title="Import ve Export Merkezi" description="Excel ile toplu kontrol ekleme/güncelleme, yıllık plan aktarımı, şablonlar ve raporlar" showMode={false} />
            <Tabs activeTab={tab} onChange={setTab} tabs={[{ key: 'import', label: 'Import' }, { key: 'export', label: 'Export ve şablonlar' }, { key: 'history', label: 'Import geçmişi' }]} className="mb-5" />

            {tab === 'import' && (
                <div className="space-y-5">
                    <ol className="flex flex-wrap gap-2" aria-label="Import adımları">
                        {STEPS.map((l, i) => <li key={l} className={`rounded-full px-3 py-1 text-xs ${i === step ? 'bg-blue-600 text-white' : i < step ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'}`}>{i + 1}. {l}</li>)}
                    </ol>
                    <Card title="1. Dosya yükleme">
                        <div className="flex flex-wrap items-end gap-4 text-sm">
                            <label><span className="mb-1 block font-medium">Import türü</span>
                                <select value={kind} disabled={busy} onChange={(e) => { setKind(e.target.value as any); reset(); }} className="rounded-md border border-slate-300 px-2 py-1.5">
                                    <option value="CONTROL_INVENTORY">Kontrol Envanteri (toplu ekleme / güncelleme)</option>
                                    <option value="ANNUAL_PLAN">{year} Yıllık Planı (taslağa)</option>
                                </select></label>
                            <label><span className="mb-1 block font-medium">Excel dosyası (.xlsx, en fazla {limits.maxMb} MB / {n0(limits.maxRows)} satır)</span>
                                <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => {
                                    const selected = e.currentTarget.files?.[0] ?? null;
                                    e.currentTarget.value = '';
                                    void onFile(selected);
                                }} className="text-sm" disabled={busy} /></label>
                            <Button variant="outline" size="sm" onClick={() => template(kind, false)} loading={busy}>Boş şablonu indir</Button>
                        </div>
                        {file && <p className="mt-3 text-sm text-slate-600">{file.name}</p>}
                        {busy && <p className="mt-3 text-sm text-slate-500">Dosya okunuyor ve sunucuda doğrulanıyor…</p>}
                        {parsed?.errors.length ? (
                            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800"><b>Dosya reddedildi — hiçbir kayıt değişmedi:</b><ul className="ml-5 list-disc">{parsed.errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}</ul></div>
                        ) : null}
                    </Card>

                    {preview && (
                        <>
                            <Card title="2–3. Doğrulama, referans ve mükerrer kontrolü">
                                {critical.length ? <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800"><b>Şablon geçersiz:</b> {critical.map((i: any) => i.msg).join(' · ')}</div> : (
                                    <>
                                        <KpiGrid columns={6}>
                                            <KpiCard title="Satır" value={n0(s.total)} />
                                            <KpiCard title={kind === 'ANNUAL_PLAN' ? 'Plana eklenecek' : 'Yeni kontrol'} value={n0(kind === 'ANNUAL_PLAN' ? s.include : s.add)} variant="success" />
                                            <KpiCard title="Güncellenecek" value={n0(s.update + s.activate + s.deactivate + s.exclude)} variant="info" />
                                            <KpiCard title="Değişiklik yok" value={n0(s.nochange)} />
                                            <KpiCard title="Hatalı satır" value={n0(s.error)} variant={s.error ? 'critical' : 'success'} />
                                            <KpiCard title="Uyarı" value={n0(s.warnings)} variant={s.warnings ? 'warning' : 'default'} />
                                        </KpiGrid>
                                        {preview.previousImport && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Bu dosya daha önce aktarılmış ({new Date(preview.previousImport.createdAt).toLocaleString('tr-TR')}). Yeni satırlar mükerrer kontrolüyle reddedilir; mevcut kayıtlar “değişiklik yok” görünür.</p>}
                                        {(preview.templateIssues ?? []).filter((i: any) => i.level !== 'Kritik').map((i: any) => <p key={i.field} className="mt-1 text-xs text-amber-700">{i.msg}</p>)}
                                        {s.links.total > 0 && <p className="mt-2 text-sm text-slate-600">Mevzuat/risk eşleştirmeleri: {s.links.add} eklenecek, {s.links.existing} zaten var, {s.links.error} hatalı.</p>}
                                    </>
                                )}
                            </Card>
                            {!critical.length && (
                                <Card title="4. Değişikliklerin ön izlemesi" actions={
                                    <div className="flex items-center gap-2 text-sm">
                                        <select aria-label="Satır filtresi" value={only} onChange={(e) => setOnly(e.target.value as any)} className="rounded-md border border-slate-300 px-2 py-1"><option value="all">Tüm satırlar</option><option value="change">Yalnız değişenler</option><option value="error">Hata/uyarı olanlar</option></select>
                                        <Button size="sm" variant="outline" onClick={() => downloadImportReport(preview, `Import_Dogrulama_${file?.name ?? ''}`)}>Hata raporunu indir</Button>
                                    </div>}>
                                    {preview.impact && !preview.impact.error && (
                                        <div className="mb-3 grid gap-2 sm:grid-cols-4">
                                            {[['Plandaki kontrol', 'active'], ['Yıllık tekrar', 'exec'], ['İş yükü (s)', 'workload'], ['Kapasite kullanımı (puan)', 'util']].map(([l, k]) => {
                                                const b = preview.impact.before[k], a = preview.impact.after[k];
                                                return <div key={k} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm"><div className="text-xs text-slate-500">{l} — {year} planlama etkisi</div><b>{k === 'util' ? `%${(b * 100).toFixed(1)} → %${(a * 100).toFixed(1)}` : `${n0(b)} → ${n0(a)}`}</b> <span className="text-xs text-slate-500">({k === 'util' ? `${((a - b) * 100).toFixed(1)}` : signed(a - b)})</span></div>;
                                            })}
                                        </div>
                                    )}
                                    {preview.impact?.error && <p className="mb-2 text-sm text-red-700">Etki hesaplanamadı: {preview.impact.error}</p>}
                                    <SimpleTable maxHeight={460} dense head={['Satır', 'İşlem', 'Sonuç', 'Kontrol', 'Değişiklikler', 'Hata / uyarı']}
                                        rows={shown.map((r: any) => [r.rowNo, r.op, <span key="a" className={ACTION_CLASS[r.action]}>{ACTION_LABEL[r.action]}</span>, r.controlCode ?? '—',
                                            <span key="c" className="text-xs">{r.changes.slice(0, 6).map((c: any) => `${c.label}: ${fmtVal(c.old)} → ${fmtVal(c.new)}`).join(' · ')}{r.changes.length > 6 ? ` (+${r.changes.length - 6})` : ''}</span>,
                                            <span key="i" className="text-xs">{r.issues.map((i: any) => <span key={i.msg} className={`block ${i.level === 'Kritik' ? 'text-red-700' : i.level === 'Uyarı' ? 'text-amber-700' : 'text-slate-500'}`}>{i.level}: {i.msg}</span>)}</span>])} />
                                </Card>
                            )}
                            {!critical.length && step < 5 && (
                                <Card title="5. Onay">
                                    <fieldset className="space-y-2 text-sm">
                                        <label className="flex items-start gap-2"><input type="radio" checked={mode === 'all'} onChange={() => revalidate('all')} /> <span><b>Tümü ya da hiçbiri</b> — hatalı satır varsa aktarım yapılmaz (önerilen).</span></label>
                                        <label className="flex items-start gap-2"><input type="radio" checked={mode === 'valid'} onChange={() => revalidate('valid')} /> <span><b>Yalnız geçerli satırlar</b> — hatalı satırlar atlanır ve raporlanır.</span></label>
                                    </fieldset>
                                    <div className="mt-3 flex items-center gap-3">
                                        <Button onClick={() => setConfirm(true)} loading={busy} disabled={preview.blocked || !(s.add + s.update + s.include + s.exclude + s.activate + s.deactivate + s.links.add)}>Aktarımı onayla</Button>
                                        <Button variant="outline" onClick={reset}>Vazgeç</Button>
                                        {preview.blocked && <span className="text-sm text-red-700">Hatalı satırlar giderilmeden “tümü ya da hiçbiri” modunda aktarım yapılamaz.</span>}
                                    </div>
                                </Card>
                            )}
                        </>
                    )}
                    {result && step === 5 && (
                        <Card title="6. Sonuç raporu">
                            {result.applied ? (
                                <div className="space-y-2 text-sm">
                                    <p className="text-emerald-700"><b>Aktarım tamamlandı.</b> İşlem no: <code>{result.jobId}</code></p>
                                    <p>Yeni kontrol: {n0(result.result?.written?.created)} · Güncellenen: {n0(result.result?.written?.updated)} · Durum değişikliği: {n0(result.result?.written?.statusChanged)} · Plan kalemi: {n0(result.result?.written?.planItems)} · Eşleştirme: {n0(result.result?.written?.linksAdded)} · Atlanan hatalı satır: {n0(result.summary?.error)}</p>
                                    <p className="text-slate-600">Değişiklikler denetim izine yazıldı; plan, takvim, iş yükü ve analiz ekranları yeniden hesaplandı.</p>
                                </div>
                            ) : <p className="text-sm text-red-700"><b>Aktarım yapılmadı; hiçbir kayıt değiştirilmedi.</b> {result.error ?? result.message}</p>}
                            <div className="mt-3 flex gap-2"><Button size="sm" variant="outline" onClick={() => downloadImportReport(result, `Import_Sonuc_${file?.name ?? ''}`)}>Sonuç raporunu indir</Button><Button size="sm" onClick={reset}>Yeni import</Button></div>
                        </Card>
                    )}
                    {confirm && <ConfirmDialog open onClose={() => setConfirm(false)} onConfirm={apply} title="Aktarımı onayla" variant="warning"
                        message={`${kind === 'ANNUAL_PLAN' ? `${year} yıllık plan taslağına` : 'Kontrol envanterine'} ${s.add + s.update + s.include + s.exclude + s.activate + s.deactivate} satır yazılacak${mode === 'valid' && s.error ? `, ${s.error} hatalı satır atlanacak` : ''}. İşlem tek seferde yapılır; hata olursa hiçbir kayıt değişmez.`} confirmLabel="Aktar" />}
                </div>
            )}

            {tab === 'export' && (
                <div className="grid gap-5 lg:grid-cols-2">
                    <Card title="Şablonlar">
                        <div className="space-y-2 text-sm">
                            <ExportRow label="Kontrol envanteri import şablonu (boş)" onClick={() => template('CONTROL_INVENTORY', false)} busy={busy} />
                            <ExportRow label="Mevcut kontrol envanterini dışa aktar (yeniden yüklenebilir şablon biçiminde)" onClick={() => template('CONTROL_INVENTORY', true)} busy={busy} />
                            <ExportRow label={`${year} yıllık plan import şablonu (boş)`} onClick={() => template('ANNUAL_PLAN', false)} busy={busy} />
                            <ExportRow label={`${year} yıllık planını dışa aktar (yeniden yüklenebilir)`} onClick={() => template('ANNUAL_PLAN', true)} busy={busy || !data} />
                            <p className="text-xs text-slate-500">Şablonlarda “Geçerli Parametreler” sayfası {year} yılı parametre kodlarını, direktörlük/birim adlarını ve ekip e-postalarını içerir.</p>
                        </div>
                    </Card>
                    <Card title="Raporlar">
                        <div className="space-y-2 text-sm">
                            <ExportRow label={`${year} kontrol takvimi (kontrol × ay)`} onClick={() => data && downloadCalendar(data, names)} busy={!data} />
                            <ExportRow label={`${year} analiz ve matrisler (özet, aylık, kapasite, periyot, direktörlük, kategori, plan, risk, mevzuat)`} onClick={() => data && downloadAnalysis(data, names)} busy={!data} />
                            <ExportRow label="Veri sözlüğü ve alan açıklamaları" onClick={async () => { const d = await planningApi.dictionary(); await downloadDictionary(d.fields, d.paramGroups); }} busy={false} />
                            <p className="text-xs text-slate-500">Raporlar değer olarak yazılır, grafik içermez. Metin hücreleri formül olarak yorumlanmaz.</p>
                        </div>
                    </Card>
                </div>
            )}

            {tab === 'history' && (
                <Card title="Import geçmişi (son 100)" actions={<Button size="sm" variant="outline" onClick={loadJobs}>Yenile</Button>}>
                    <SimpleTable head={['Tarih', 'Tür', 'Yıl', 'Dosya', 'Kullanıcı', 'Durum', 'Özet']}
                        rows={jobs.map((j) => [new Date(j.createdAt).toLocaleString('tr-TR'), j.kind === 'ANNUAL_PLAN' ? 'Yıllık plan' : 'Envanter', j.year ?? '—', j.fileName, j.createdBy,
                            <span key="s" className={j.status === 'APPLIED' ? 'text-emerald-700' : 'text-red-700'}>{j.status === 'APPLIED' ? 'Uygulandı' : 'Başarısız (geri alındı)'}</span>,
                            <span key="o" className="text-xs">{j.status === 'APPLIED' ? `yeni ${j.summary?.written?.created ?? 0} · güncelleme ${j.summary?.written?.updated ?? 0} · plan ${j.summary?.written?.planItems ?? 0} · hatalı ${j.summary?.error ?? 0}` : j.error}</span>])} />
                </Card>
            )}
        </>
    );
}

function fmtVal(v: unknown) {
    if (v === null || v === undefined || v === '') return '—';
    if (Array.isArray(v)) return v.join(',');
    if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
    const s = String(v);
    return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

function ExportRow({ label, onClick, busy }: { label: string; onClick: () => void; busy: boolean }) {
    return <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 px-3 py-2"><span>{label}</span><Button aria-label={label} size="sm" variant="outline" onClick={onClick} disabled={busy}>İndir</Button></div>;
}
