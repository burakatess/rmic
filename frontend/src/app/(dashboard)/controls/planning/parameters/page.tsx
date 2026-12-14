'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, ConfirmDialog, Modal, Tabs } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi from '@/lib/planning-api';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import type { Holiday, ParamGroupMeta, PlanningParam } from '@/types/planning';

const inp = 'w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';

/** Parametre Yönetimi — yıl bazlı parametre setleri, resmî tatiller, planlama yılları ve birimler. Her değişiklik yetki + denetim izine tabidir. */
export default function ParametersPage() {
    const { year, years, reload, reloadYears } = usePlanning();
    const [tab, setTab] = useState(useSearchParams().get('tab') === 'years' ? 'years' : 'params');
    const selectedYear = years.find(item => item.year === year);
    return (
        <>
            <PlanningHeader title="Parametre Yönetimi" description={`${year} yılı planlama parametreleri, tatiller ve birimler`} showMode={false} />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm">
                <div>
                    <p className="font-semibold text-slate-900">{year} parametre onayı · {selectedYear?.planStatusLabel ?? 'Plan yok'}</p>
                    <p className="mt-1 text-slate-700">Yılın parametreleri Yıllık BT İç Kontrol Planı ile birlikte onaylanır. Onayda kullanılan değerler plan revizyonuna kaydedilir.</p>
                    {selectedYear?.locked && <p className="mt-1 text-xs font-medium text-slate-700">Bu yılın parametreleri ve tatil takvimi kilitli.</p>}
                </div>
                <Link href={`/controls/planning/calendar?year=${year}`} className="font-semibold text-blue-700 hover:underline">Takvim ve onay işlemlerini aç →</Link>
            </div>
            <Tabs activeTab={tab} onChange={setTab} className="mb-5" tabs={[{ key: 'params', label: 'Planlama parametreleri' }, { key: 'holidays', label: 'Resmî tatiller' }, { key: 'years', label: 'Planlama yılları' }, { key: 'units', label: 'Birimler' }]} />
            {tab === 'params' && <ParamsTab key={year} onChange={reload} />}
            {tab === 'holidays' && <HolidaysTab key={year} locked={selectedYear?.locked ?? false} onChange={reload} />}
            {tab === 'years' && <YearsTab onChange={async () => { await reloadYears(); await reload(); }} />}
            {tab === 'units' && <UnitsTab onChange={reload} />}
        </>
    );
}

function valueText(g: ParamGroupMeta | undefined, v: any): string {
    if (!g || v === null || v === undefined) return '—';
    switch (g.valueType) {
        case 'freq': return `${v.tip}, ${v.aralik} ay, çarpan ${v.carpan}, 2. kontrolcü ${v.ikinci ? 'var' : 'yok'}, dönem sonu ${v.donemSonu}. ay`;
        case 'depth': return `Hz ${v.hz} · Uyg ${v.uyg} · Değ ${v.deg} · 2.K ${v.ik} saat`;
        case 'rate': return `%${Math.round(Number(v) * 100)}`;
        case 'difficulty': return `Geliştirme ${v.gelistirme} s · puan ${v.puan}`;
        default: return Array.isArray(v) ? v.join(', ') : String(v);
    }
}

function ParamsTab({ onChange }: { onChange: () => Promise<void> }) {
    const { year, data } = usePlanning();
    const toast = useToast();
    const [set, setSet] = useState<{ sourceYear: number | null; inherited: boolean; params: PlanningParam[]; lock: any } | null>(null);
    const [group, setGroup] = useState('SIKLIK');
    const [edit, setEdit] = useState<any | null>(null);
    const [del, setDel] = useState<PlanningParam | null>(null);
    const [busy, setBusy] = useState(false);
    const groups: ParamGroupMeta[] = data?.lookups.paramGroups ?? [];
    const meta = groups.find((g) => g.code === group);
    const load = useCallback(async () => { try { setSet(await planningApi.params(year)); } catch (e: any) { toast.error('Parametreler yüklenemedi', e?.message); } }, [year, toast]);
    useEffect(() => { void load(); }, [load]);
    const list = useMemo(() => (set?.params ?? []).filter((p) => p.group === group), [set, group]);
    const locked = !!set?.lock.locked;

    const openEdit = (p?: PlanningParam) => {
        const v = p?.value;
        setEdit(p ? { ...p, _v: meta?.valueType === 'rate' ? Math.round(Number(v) * 1000) / 10 : meta?.valueType === 'sys' ? (Array.isArray(v) ? v.join(',') : String(v)) : v ? { ...v } : {} }
            : { group, code: '', name: '', isActive: true, sortOrder: (list.at(-1)?.sortOrder ?? 0) + 1, _v: meta?.valueType === 'depth' ? { hz: 0, uyg: 0, deg: 0, ik: 0 } : meta?.valueType === 'difficulty' ? { gelistirme: 40, puan: 3 } : meta?.valueType === 'rate' ? 0 : {} });
    };
    const toValue = () => {
        const v = edit._v;
        switch (meta?.valueType) {
            case 'none': return undefined;
            case 'rate': return Number(v) / 100;
            case 'number': return Number(v);
            case 'sys': {
                const orig = edit.value;
                if (Array.isArray(orig)) return String(v).split(',').map((x: string) => Number(x.trim()));
                if (typeof orig === 'boolean') return v === true || v === 'true';
                if (typeof orig === 'number') return Number(String(v).replace(',', '.'));
                return String(v);
            }
            case 'freq': return { tip: v.tip, aralik: Number(v.aralik), carpan: Number(v.carpan), ikinci: !!v.ikinci, donemSonu: Number(v.donemSonu) };
            case 'depth': return { hz: Number(v.hz), uyg: Number(v.uyg), deg: Number(v.deg), ik: Number(v.ik) };
            case 'difficulty': return { gelistirme: Number(v.gelistirme), puan: Number(v.puan) };
        }
    };
    const save = async () => {
        setBusy(true);
        try {
            const body: Record<string, unknown> = { name: edit.name, description: edit.description ?? undefined, isActive: edit.isActive, sortOrder: Number(edit.sortOrder) || 0, ...(meta?.parent ? { parentCode: edit.parentCode || undefined } : {}) };
            const value = toValue();
            if (value !== undefined) body.value = value;
            if (edit.id && !String(edit.id).startsWith('default:') && !set?.inherited) await planningApi.updateParam(edit.id, body);
            else await planningApi.createParam(year, { ...body, group, code: edit.code });
            toast.success('Parametre kaydedildi', 'Etkilenen planlama ekranları yeniden hesaplandı.');
            setEdit(null); await load(); await onChange();
        } catch (e: any) { toast.error('Kaydedilemedi', e?.message); } finally { setBusy(false); }
    };
    const remove = async () => {
        if (!del?.id) return;
        try { await planningApi.deleteParam(del.id); toast.success('Parametre silindi'); setDel(null); await load(); await onChange(); }
        catch (e: any) { toast.error('Silinemedi', e?.message); setDel(null); }
    };

    return (
        <div className="grid gap-5 lg:grid-cols-4">
            <Card title="Parametre grupları">
                <ul className="space-y-1 text-sm">
                    {groups.map((g) => (
                        <li key={g.code}><button type="button" onClick={() => setGroup(g.code)} className={`w-full rounded-md px-2 py-1.5 text-left ${g.code === group ? 'bg-blue-600 text-white' : 'hover:bg-slate-100'}`}>
                            {g.name} <span className={`text-xs ${g.code === group ? 'text-blue-100' : 'text-slate-400'}`}>({(set?.params ?? []).filter((p) => p.group === g.code).length})</span></button></li>
                    ))}
                </ul>
            </Card>
            <div className="space-y-4 lg:col-span-3">
                {set?.inherited && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">{year} yılının kendi parametre seti yok; {set.sourceYear ?? 'varsayılan'} {set.sourceYear ? 'yılının seti' : 'set'} gösteriliyor. İlk değişiklikte {year} için set oluşturulur (kaynak yıldan kopyalanır). İsterseniz “Planlama yılları” sekmesinden yılı açıkça oluşturabilirsiniz.</div>}
                {locked && <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">{year} planı {set?.lock.yearStatus === 'ARCHIVED' ? 'arşivlenmiş' : 'onay sürecinde veya onaylı'}; parametreler salt okunurdur. Değişiklik için Yıllık Plan'da revizyon başlatınız (değişiklik talebi veya taslağı düzenleme).</div>}
                <Card title={meta?.name ?? group} actions={!locked && !meta?.system ? <Button size="sm" onClick={() => openEdit()}>Yeni değer</Button> : undefined}>
                    <p className="mb-3 text-xs text-slate-500">{meta?.description}</p>
                    <SimpleTable head={['Kod', 'Ad', ...(meta?.parent ? ['Üst değer'] : []), ...(meta?.valueType !== 'none' ? ['Değer'] : []), 'Durum', '']}
                        rows={list.map((p) => [<code key="c" className="text-xs">{p.code}</code>, <span key="n">{p.name}{p.description && meta?.valueType === 'sys' ? <span className="block text-xs text-slate-500">{p.description}</span> : null}</span>,
                            ...(meta?.parent ? [p.parentCode ?? '—'] : []), ...(meta?.valueType !== 'none' ? [<span key="v" className="text-xs">{valueText(meta, p.value)}</span>] : []),
                            p.isActive === false ? <span key="s" className="text-amber-700">Pasif</span> : 'Aktif',
                            !locked ? <span key="a" className="flex justify-end gap-1"><Button size="xs" variant="ghost" onClick={() => openEdit(p)}>Düzenle</Button>{!meta?.system && !p.isSystem && !set?.inherited && <Button size="xs" variant="ghost" onClick={() => setDel(p)}>Sil</Button>}</span> : ''])} />
                </Card>
            </div>
            {edit && meta && (
                <Modal open size="lg" onClose={() => setEdit(null)} title={`${meta.name} — ${edit.id ? edit.code : 'yeni değer'}`} description={`${year} parametre seti`}
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Vazgeç</Button><Button onClick={save} loading={busy} disabled={!edit.code || !edit.name}>Kaydet</Button></div>}>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                        <label><span className="font-medium">Kod</span><input className={inp} value={edit.code} disabled={!!edit.id} maxLength={40} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase().replace(/\s+/g, '_') })} /></label>
                        <label><span className="font-medium">Sıra</span><input type="number" className={inp} value={edit.sortOrder ?? 0} onChange={(e) => setEdit({ ...edit, sortOrder: e.target.value })} /></label>
                        <label className="col-span-2"><span className="font-medium">Ad</span><input className={inp} value={edit.name} maxLength={200} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                        {meta.parent && (
                            <label className="col-span-2"><span className="font-medium">Üst değer ({groups.find((g) => g.code === meta.parent)?.name})</span>
                                <select className={inp} value={edit.parentCode ?? ''} onChange={(e) => setEdit({ ...edit, parentCode: e.target.value })}><option value="">—</option>{(set?.params ?? []).filter((p) => p.group === meta.parent).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></label>
                        )}
                        {meta.valueType === 'rate' && <label><span className="font-medium">Kazanım oranı (%)</span><input type="number" min={0} max={100} className={inp} value={edit._v} onChange={(e) => setEdit({ ...edit, _v: e.target.value })} /></label>}
                        {meta.valueType === 'number' && <label><span className="font-medium">Puan (0–5)</span><input type="number" min={0} max={5} className={inp} value={edit._v ?? ''} onChange={(e) => setEdit({ ...edit, _v: e.target.value })} /></label>}
                        {meta.valueType === 'sys' && <label className="col-span-2"><span className="font-medium">Değer {Array.isArray(edit.value) ? '(virgülle ayrılmış sayılar)' : typeof edit.value === 'boolean' ? '(true / false)' : ''}</span><input className={inp} value={edit._v} onChange={(e) => setEdit({ ...edit, _v: e.target.value })} /></label>}
                        {meta.valueType === 'depth' && (['hz', 'uyg', 'deg', 'ik'] as const).map((k) => <label key={k}><span className="font-medium">{{ hz: 'Hazırlık', uyg: 'Uygulama', deg: 'Değerlendirme', ik: 'İkinci kontrolcü' }[k]} (saat)</span><input type="number" min={0} step={0.5} className={inp} value={edit._v[k]} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, [k]: e.target.value } })} /></label>)}
                        {meta.valueType === 'difficulty' && <>
                            <label><span className="font-medium">Geliştirme süresi (saat)</span><input type="number" min={0} className={inp} value={edit._v.gelistirme} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, gelistirme: e.target.value } })} /></label>
                            <label><span className="font-medium">Uygulanabilirlik puanı (1–5)</span><input type="number" min={1} max={5} className={inp} value={edit._v.puan} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, puan: e.target.value } })} /></label></>}
                        {meta.valueType === 'freq' && <>
                            <label><span className="font-medium">Hesap tipi</span><select className={inp} value={edit._v.tip} disabled onChange={() => undefined}><option>{edit._v.tip}</option></select></label>
                            <label><span className="font-medium">Periyot aralığı (ay)</span><input type="number" className={inp} value={edit._v.aralik} disabled /></label>
                            <label><span className="font-medium">Süre çarpanı</span><input type="number" step={0.01} min={0} className={inp} value={edit._v.carpan} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, carpan: e.target.value } })} /></label>
                            <label><span className="font-medium">Dönem sonu ayı</span><input type="number" min={1} max={12} className={inp} value={edit._v.donemSonu} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, donemSonu: e.target.value } })} /></label>
                            <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={!!edit._v.ikinci} onChange={(e) => setEdit({ ...edit, _v: { ...edit._v, ikinci: e.target.checked } })} /> İkinci kontrolcü varsayılan olarak gerekli</label></>}
                        {!edit.isSystem && <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> Aktif (pasif değerler yeni kayıtlarda seçilemez; mevcut kayıtlar korunur)</label>}
                    </div>
                </Modal>
            )}
            {del && <ConfirmDialog open onClose={() => setDel(null)} onConfirm={remove} title="Parametreyi sil" variant="danger" confirmLabel="Sil"
                message={`“${del.name}” ${year} parametre setinden silinecek. Kontrollerde veya ekipte kullanılıyorsa silme engellenir; bu durumda pasifleştiriniz.`} />}
        </div>
    );
}

function HolidaysTab({ onChange, locked }: { onChange: () => Promise<void>; locked: boolean }) {
    const { year } = usePlanning();
    const toast = useToast();
    const [list, setList] = useState<Holiday[]>([]);
    const [edit, setEdit] = useState<any | null>(null);
    const [del, setDel] = useState<Holiday | null>(null);
    const load = useCallback(async () => { try { setList(await planningApi.holidays(year)); } catch (e: any) { toast.error('Tatiller yüklenemedi', e?.message); } }, [year, toast]);
    useEffect(() => { void load(); }, [load]);
    const save = async () => {
        try {
            if (edit.id) await planningApi.updateHoliday(edit.id, { description: edit.description, halfDay: !!edit.halfDay });
            else await planningApi.createHoliday({ date: edit.date, description: edit.description, halfDay: !!edit.halfDay });
            toast.success('Tatil kaydedildi', 'İş günü, kapasite ve günlük/haftalık uygulama sayıları yeniden hesaplandı.'); setEdit(null); await load(); await onChange();
        } catch (e: any) { toast.error('Kaydedilemedi', e?.message); }
    };
    const remove = async () => { if (!del) return; try { await planningApi.deleteHoliday(del.id); setDel(null); await load(); await onChange(); } catch (e: any) { toast.error('Silinemedi', e?.message); setDel(null); } };
    return (
        <Card title={`${year} resmî tatilleri (${list.length})`} actions={!locked && <Button size="sm" onClick={() => setEdit({ date: `${year}-01-01`, description: '', halfDay: false })}>Tatil ekle</Button>}>
            <p className="mb-3 text-xs text-slate-500">Dini bayram tarihleri her yıl girilmelidir. Yarım gün (arife) kapasiteden 0,5 gün düşer, günlük kontrol sayısını değiştirmez. Tatile denk gelen görev hedef tarihi önceki iş gününe alınır (yalnız yeni üretilen görevlerde).</p>
            {list.length === 0 && <p className="mb-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">{year} için tatil tanımlı değil; iş günleri tatiller düşülmeden hesaplanıyor.</p>}
            <SimpleTable head={['Tarih', 'Gün', 'Açıklama', 'Tür', '']} rows={list.map((h) => {
                const d = new Date(h.date);
                return [d.toLocaleDateString('tr-TR', { timeZone: 'UTC' }), d.toLocaleDateString('tr-TR', { weekday: 'long', timeZone: 'UTC' }), h.description, h.halfDay ? 'Yarım gün' : 'Tam gün',
                    !locked && <span key="a" className="flex justify-end gap-1"><Button size="xs" variant="ghost" onClick={() => setEdit({ ...h, date: h.date.slice(0, 10) })}>Düzenle</Button><Button size="xs" variant="ghost" onClick={() => setDel(h)}>Sil</Button></span>];
            })} />
            {edit && (
                <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Tatili düzenle' : 'Tatil ekle'} footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Vazgeç</Button><Button onClick={save} disabled={!edit.description || !edit.date}>Kaydet</Button></div>}>
                    <div className="space-y-3 text-sm">
                        <label className="block"><span className="font-medium">Tarih</span><input type="date" className={inp} value={edit.date} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, date: e.target.value })} /></label>
                        <label className="block"><span className="font-medium">Açıklama</span><input className={inp} value={edit.description} maxLength={200} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
                        <label className="flex items-center gap-2"><input type="checkbox" checked={!!edit.halfDay} onChange={(e) => setEdit({ ...edit, halfDay: e.target.checked })} /> Yarım gün (arife)</label>
                    </div>
                </Modal>
            )}
            {del && <ConfirmDialog open onClose={() => setDel(null)} onConfirm={remove} title="Tatili sil" variant="danger" confirmLabel="Sil" message={`${new Date(del.date).toLocaleDateString('tr-TR', { timeZone: 'UTC' })} — ${del.description} silinecek.`} />}
        </Card>
    );
}

function YearsTab({ onChange }: { onChange: () => Promise<void> }) {
    const { years, year } = usePlanning();
    const toast = useToast();
    const [form, setForm] = useState<{ year: number; copyFromYear: string; copyTeam: boolean; note: string } | null>(null);
    const [arch, setArch] = useState<{ year: number; status: 'ACTIVE' | 'ARCHIVED' } | null>(null);
    const create = async () => {
        try {
            const r = await planningApi.createYear({ year: Number(form!.year), copyFromYear: form!.copyFromYear ? Number(form!.copyFromYear) : undefined, copyTeam: form!.copyTeam, note: form!.note || undefined });
            toast.success(`${form!.year} planlama yılı oluşturuldu`, `${r.paramCount} parametre ${r.paramSourceYear ? `${r.paramSourceYear} yılından` : 'varsayılanlardan'} kopyalandı; ${r.teamCopied} ekip profili.`);
            setForm(null); await onChange();
        } catch (e: any) { toast.error('Yıl oluşturulamadı', e?.message); }
    };
    const setStatus = async () => {
        try { await planningApi.setYearStatus(arch!.year, arch!.status); toast.success(arch!.status === 'ARCHIVED' ? 'Yıl arşivlendi' : 'Yıl arşivden çıkarıldı'); setArch(null); await onChange(); }
        catch (e: any) { toast.error('Durum değiştirilemedi', e?.message); setArch(null); }
    };
    return (
        <Card title="Planlama yılları" actions={<Button size="sm" onClick={() => setForm({ year: Math.max(year, ...years.map((y) => y.year)) + 1, copyFromYear: String(Math.max(year, ...years.map((y) => y.year))), copyTeam: true, note: '' })}>Yeni yıl</Button>}>
            <p className="mb-3 text-xs text-slate-500">Yeni yıl, kaynak yılın parametre setini (ve isteğe bağlı ekip kapasite profillerini) kopyalar; önceki yılın kayıtları, testleri, bulguları ve aksiyonları değişmez. Kontrol kapsamı Yıllık Plan ekranında “önceki yıldan kopyala” ile alınır ve onay sürecinden geçer.</p>
            <SimpleTable head={['Yıl', 'Parametre seti', 'Plan durumu', 'Kaynak yıl', 'Kilit', '']} rows={years.map((y) => [
                <b key="y">{y.year}</b>, y.defined ? 'Tanımlı' : <span key="d" className="text-amber-700">Tanımsız</span>, y.status === 'ARCHIVED' ? 'Arşivlendi' : y.planStatusLabel, y.copiedFromYear ?? '—', y.locked ? 'Parametreler kilitli' : 'Düzenlenebilir',
                y.defined ? <Button key="a" size="xs" variant="ghost" onClick={() => setArch({ year: y.year, status: y.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED' })}>{y.status === 'ARCHIVED' ? 'Arşivden çıkar' : 'Arşivle'}</Button> : ''])} />
            {form && (
                <Modal open onClose={() => setForm(null)} title="Yeni planlama yılı" footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setForm(null)}>Vazgeç</Button><Button onClick={create}>Oluştur</Button></div>}>
                    <div className="space-y-3 text-sm">
                        <label className="block"><span className="font-medium">Yıl</span><input type="number" min={2000} max={2100} className={inp} value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) })} /></label>
                        <label className="block"><span className="font-medium">Parametreleri kopyala</span><select className={inp} value={form.copyFromYear} onChange={(e) => setForm({ ...form, copyFromYear: e.target.value })}>
                            <option value="">En yakın önceki yıl / varsayılan</option>{years.filter((y) => y.defined).map((y) => <option key={y.year} value={y.year}>{y.year}</option>)}</select></label>
                        <label className="flex items-center gap-2"><input type="checkbox" checked={form.copyTeam} onChange={(e) => setForm({ ...form, copyTeam: e.target.checked })} /> Ekip kapasite profillerini de kopyala (pasif kullanıcılar hariç)</label>
                        <label className="block"><span className="font-medium">Not</span><input className={inp} value={form.note} maxLength={1000} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
                    </div>
                </Modal>
            )}
            {arch && <ConfirmDialog open onClose={() => setArch(null)} onConfirm={setStatus} title={arch.status === 'ARCHIVED' ? `${arch.year} yılını arşivle` : `${arch.year} yılını arşivden çıkar`} variant="warning" confirmLabel="Onayla"
                message={arch.status === 'ARCHIVED' ? 'Arşivlenen yılın planı, parametreleri, tatilleri ve ekibi salt okunur olur. Dönem görevleri ve testler etkilenmez.' : 'Yıl yeniden düzenlenebilir hale gelir.'} />}
        </Card>
    );
}

function UnitsTab({ onChange }: { onChange: () => Promise<void> }) {
    const { data, year } = usePlanning();
    const toast = useToast();
    const [units, setUnits] = useState<any[]>([]);
    const [edit, setEdit] = useState<any | null>(null);
    const load = useCallback(async () => { try { setUnits(await planningApi.orgUnits()); } catch (e: any) { toast.error('Birimler yüklenemedi', e?.message); } }, [toast]);
    useEffect(() => { void load(); }, [load]);
    const save = async () => {
        try {
            if (edit.id) await planningApi.updateOrgUnit(edit.id, { name: edit.name, code: edit.code || undefined, isActive: edit.isActive });
            else await planningApi.createOrgUnit({ name: edit.name, code: edit.code || undefined, directorateId: edit.directorateId, isActive: true });
            toast.success('Birim kaydedildi'); setEdit(null); await load(); await onChange();
        } catch (e: any) { toast.error('Kaydedilemedi', e?.message); }
    };
    return (
        <Card title="Birimler (direktörlük altı)" actions={<Button size="sm" onClick={() => setEdit({ name: '', code: '', directorateId: '', isActive: true })}>Birim ekle</Button>}>
            <p className="mb-3 text-xs text-slate-500">GMY ve direktörlükleri <Link href={`/controls/planning/organization?year=${year}`} className="text-blue-700 underline">Organizasyonel Kapsam</Link> ekranından yönetebilirsiniz. Alt birimler kontrolün organizasyonel kapsamını ayrıntılandırır. Birim silinmez, pasifleştirilir (geçmiş yıllar korunur).</p>
            <SimpleTable head={['Birim', 'Kod', 'Direktörlük', 'Kontrol', 'Durum', '']} rows={units.map((u) => [u.name, u.code ?? '—', u.directorate?.name, u._count?.controls ?? 0, u.isActive ? 'Aktif' : 'Pasif',
                <Button key="e" size="xs" variant="ghost" onClick={() => setEdit({ ...u })}>Düzenle</Button>])} />
            {edit && (
                <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Birimi düzenle' : 'Birim ekle'} footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Vazgeç</Button><Button onClick={save} disabled={!edit.name || (!edit.id && !edit.directorateId)}>Kaydet</Button></div>}>
                    <div className="space-y-3 text-sm">
                        <label className="block"><span className="font-medium">Ad</span><input className={inp} value={edit.name} maxLength={200} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                        <label className="block"><span className="font-medium">Kod</span><input className={inp} value={edit.code ?? ''} maxLength={40} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></label>
                        {!edit.id && <label className="block"><span className="font-medium">Direktörlük</span><select className={inp} value={edit.directorateId} onChange={(e) => setEdit({ ...edit, directorateId: e.target.value })}><option value="">Seçiniz…</option>{(data?.lookups.directorates ?? []).filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
                        {edit.id && <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> Aktif</label>}
                    </div>
                </Modal>
            )}
        </Card>
    );
}
