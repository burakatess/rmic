'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, ConfirmDialog, KpiCard, KpiGrid, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import api from '@/lib/api';
import planningApi from '@/lib/planning-api';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { MSHORT, n0, n1, pct, toneClass, utilLabel, utilTone } from '@/components/controls/planning/planning-format';
import type { TeamMember } from '@/types/planning';

type Draft = Partial<TeamMember> & { userId: string };
const RATE_FIELDS: [keyof TeamMember, string, string][] = [['meetingRate', 'Toplantı payı (%)', 'TOPLANTI'], ['adminRate', 'İdari faaliyet payı (%)', 'IDARI'], ['otherRate', 'Diğer planlı faaliyet (%)', 'DIGER'], ['reserveRate', 'Beklenmeyen iş rezervi (%)', 'REZERV']];

/** Ekip ve Kapasite Planı — mevcut kullanıcılar üzerinden yıl bazlı kapasite profili; ayrı personel envanteri yoktur. */
export default function TeamPage() {
    const { data, year, reload, names, mode } = usePlanning();
    const toast = useToast();
    const [team, setTeam] = useState<TeamMember[]>([]);
    const [candidates, setCandidates] = useState<{ id: string; firstName: string; lastName: string; email: string }[]>([]);
    const [edit, setEdit] = useState<Draft | null>(null);
    const [remove, setRemove] = useState<TeamMember | null>(null);
    const [assign, setAssign] = useState<{ mode: 'missing' | 'all'; items: any[] } | null>(null);
    const [busy, setBusy] = useState(false);
    const archived = data?.yearInfo.yearStatus === 'ARCHIVED';

    const load = useCallback(async () => {
        try {
            setTeam(await planningApi.team(year));
            const r = await api.request<{ data: any[] }>(`/controls/annual-plan/${year}/eligible-controllers?role=assignee`);
            setCandidates(r.data);
        } catch (e: any) { toast.error('Ekip yüklenemedi', e?.message); }
    }, [year, toast]);
    useEffect(() => { void load(); }, [load]);

    const sys = data?.sys ?? {};
    const staff = useMemo(() => (data?.staff ?? []).filter((s) => s.teamMember), [data]);
    const chart = useMemo(() => staff.map((s) => ({ ad: s.name, '1. kontrolcü (s)': Math.round(s.firstWL), '2. kontrolcü (s)': Math.round(s.secondWL), kapasite: Math.round(s.cap.capacity) })), [staff]);

    const save = async () => {
        if (!edit) return;
        setBusy(true);
        try {
            const body: Record<string, unknown> = { userId: edit.userId, isActive: edit.isActive ?? true, roleTitle: edit.roleTitle ?? undefined, note: edit.note ?? undefined,
                dailyHours: edit.dailyHours ?? null, leaveDays: edit.leaveDays ?? null, trainingDays: edit.trainingDays ?? null,
                expertiseCodes: edit.expertiseCodes ?? [], areaCodes: edit.areaCodes ?? [] };
            for (const [k] of RATE_FIELDS) body[k] = edit[k] ?? null;
            await planningApi.saveTeamMember(year, body);
            toast.success('Kapasite profili kaydedildi', 'Kapasite ve iş yükü analizleri güncellendi.');
            setEdit(null); await Promise.all([load(), reload()]);
        } catch (e: any) { toast.error('Kaydedilemedi', e?.message); } finally { setBusy(false); }
    };

    const doRemove = async () => {
        if (!remove) return;
        try { await planningApi.removeTeamMember(remove.id); toast.success('Ekipten çıkarıldı'); setRemove(null); await Promise.all([load(), reload()]); }
        catch (e: any) { toast.error('Çıkarılamadı', e?.message); }
    };

    const suggest = async (m: 'missing' | 'all') => {
        setBusy(true);
        try { setAssign({ mode: m, items: await planningApi.suggestAssignments(year, m) }); }
        catch (e: any) { toast.error('Öneri hesaplanamadı', e?.message); } finally { setBusy(false); }
    };
    const applyAssign = async () => {
        if (!assign || !data) return;
        const byId = new Map(data.rows.map((r) => [r.controlId, r]));
        const items = assign.items.filter((i) => { const r = byId.get(i.controlId); return r && (r.assigneeId !== i.assigneeId || (i.secondControllerId && r.secondControllerId !== i.secondControllerId)); })
            .map((i) => ({ controlId: i.controlId, inScope: true, frequency: byId.get(i.controlId)!.frequency, assigneeId: i.assigneeId ?? '', ...(i.secondControllerId ? { secondControllerId: i.secondControllerId } : {}) }));
        if (!items.length) { setAssign(null); return toast.info('Değişiklik yok'); }
        setBusy(true);
        try {
            await planningApi.planDraftItems(year, data.meta.draftRevision, items);
            toast.success('Atamalar taslağa yazıldı', `${items.length} kontrol. Görev ayrılığı ve kontrolcü uygunluğu sunucuda doğrulandı.`);
            setAssign(null); await reload();
        } catch (e: any) { toast.error('Atama kaydedilemedi', e?.message); } finally { setBusy(false); }
    };

    const memberOf = (userId: string) => team.find((t) => t.userId === userId);
    const editable = !archived;

    return (
        <>
            <PlanningHeader title="Ekip ve Kapasite Planı" description="Çalışma günü, izin, eğitim ve faaliyet payları düşülerek kişi bazlı net kontrol kapasitesi"
                actions={editable ? <Button onClick={() => setEdit({ userId: '', isActive: true })}>Ekibe kişi ekle</Button> : undefined} />
            <PlanningGate>
                {data && (
                    <div className="space-y-5">
                        <KpiGrid columns={6}>
                            <KpiCard title="Aktif ekip" value={n0(data.totals.teamSize)} subtitle={`${team.length} kayıtlı profil`} />
                            <KpiCard title="Hafta içi gün" value={n0(data.cal.weekdays)} subtitle={`Tatil kaybı ${n1(data.cal.holidayLoss)} gün`} />
                            <KpiCard title="Net iş günü (kapasite)" value={n0(data.cal.capDays)} subtitle={data.cal.holidaysDefined ? 'Resmî tatiller düşüldü' : 'Tatil tanımlı değil!'} variant={data.cal.holidaysDefined ? 'default' : 'warning'} />
                            <KpiCard title="Ekip kapasitesi" value={`${n0(data.totals.capacity)} s`} variant="primary" />
                            <KpiCard title="Planlanan iş yükü" value={`${n0(data.totals.workload)} s`} subtitle={`Atanmamış: ${n0(data.totals.unassignedWL)} s`} />
                            <KpiCard title="Kullanım" value={pct(data.totals.util)} variant={({ success: 'success', info: 'info', warning: 'warning', critical: 'critical' } as const)[utilTone(data.totals.util, sys)]} subtitle={utilLabel(data.totals.util, sys)} />
                        </KpiGrid>

                        <Card title="Kişi bazlı kapasite ve iş yükü" actions={editable && mode === 'plan' ? (
                            <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => suggest('missing')} loading={busy}>Eksik atamaları öner</Button><Button size="sm" variant="outline" onClick={() => suggest('all')} loading={busy}>Tümünü yeniden dağıt (öneri)</Button></div>
                        ) : undefined}>
                            <SimpleTable head={['Personel', 'Günlük saat', 'Brüt (s)', 'Tatil (s)', 'İzin (s)', 'Eğitim (s)', 'Net (s)', 'Faaliyet payları (s)', 'Kapasite (s)', '1. kontrolcü (s)', '2. kontrolcü (s)', 'Toplam (s)', 'Kullanım', 'Kalan (s)', '']}
                                rows={staff.map((s) => {
                                    const m = memberOf(s.userId);
                                    const ded = Object.values(s.cap.ded).reduce((a, b) => a + b, 0);
                                    return [
                                        <span key="n"><b>{s.name}</b>{!s.isActive && <span className="ml-1 text-xs text-amber-700">(pasif)</span>}<span className="block text-xs text-slate-500">{s.count1} kontrol 1. · {s.count2} kontrol 2.</span></span>,
                                        n1(s.cap.saat), n0(s.cap.grossHours), n0(s.cap.holidayHours), n0(s.cap.leaveHours), n0(s.cap.trainingHours), n0(s.cap.netHours), n0(ded), <b key="c">{n0(s.cap.capacity)}</b>,
                                        n0(s.firstWL), n0(s.secondWL), <b key="t">{n0(s.total)}</b>,
                                        <span key="u" className={`rounded px-1.5 py-0.5 ${toneClass[utilTone(s.util, sys)]}`}>{Number.isFinite(s.util) ? pct(s.util, 0) : '—'}</span>,
                                        <span key="r" className={s.remaining < 0 ? 'font-semibold text-red-600' : ''}>{n0(s.remaining)}</span>,
                                        editable && m ? <span key="a" className="flex justify-end gap-1"><Button size="xs" variant="ghost" onClick={() => setEdit({ ...m })}>Düzenle</Button><Button size="xs" variant="ghost" onClick={() => setRemove(m)}>Çıkar</Button></span> : '',
                                    ];
                                })}
                                footer={['Toplam', '', '', '', '', '', '', '', n0(data.totals.capacity), n0(staff.reduce((a, s) => a + s.firstWL, 0)), n0(staff.reduce((a, s) => a + s.secondWL, 0)), n0(staff.reduce((a, s) => a + s.total, 0)), pct(data.totals.util, 0), n0(data.totals.capacity - staff.reduce((a, s) => a + s.total, 0)), '']} />
                            <p className="mt-2 text-xs text-slate-500">
                                Kapasite = (hafta içi gün − resmî tatil − izin − eğitim) × günlük saat × (1 − toplantı − idari − diğer − rezerv). Boş bırakılan kişisel değerlerde {year} sistem parametreleri kullanılır
                                (günlük {sys.GUNLUK_SAAT} s, izin {sys.IZIN} gün, eğitim {sys.EGITIM} gün, oranlar %{Math.round(Number(sys.TOPLANTI) * 100)}/%{Math.round(Number(sys.IDARI) * 100)}/%{Math.round(Number(sys.DIGER) * 100)}/%{Math.round(Number(sys.REZERV) * 100)}).
                            </p>
                        </Card>

                        <div className="grid gap-5 xl:grid-cols-2">
                            <Card title="Kişi bazlı yük ve kapasite (saat)">
                                <div className="h-80">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={chart}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                            <XAxis dataKey="ad" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 12 }} /><Tooltip /><Legend />
                                            <Bar dataKey="1. kontrolcü (s)" stackId="w" fill="#2563eb" />
                                            <Bar dataKey="2. kontrolcü (s)" stackId="w" fill="#93c5fd" />
                                            <Bar dataKey="kapasite" fill="#cbd5e1" />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </Card>
                            <Card title="Aylık kapasite kullanımı (kişi × ay)">
                                <SimpleTable dense head={['Personel', ...MSHORT]} rows={staff.map((s) => [s.name, ...s.monthlyUtil.map((u, i) => <span key={i} className={`block rounded px-1 ${toneClass[utilTone(u, sys)]}`} title={`${n0(s.monthly[i])} s / ${n0(s.cap.monthlyCap[i])} s`}>{pct(u, 0)}</span>)])} />
                                {data.unassigned.length > 0 && <p className="mt-2 text-xs text-amber-700">{data.unassigned.length} rol ataması ekipte yok veya boş; {n0(data.totals.unassignedWL)} saat kişi bazlı yüklere yazılamadı.</p>}
                            </Card>
                        </div>
                    </div>
                )}
            </PlanningGate>

            {edit && data && (
                <Modal open size="lg" onClose={() => setEdit(null)} title={edit.id ? `Kapasite profili — ${names.staffName(edit.userId)}` : 'Ekibe kişi ekle'} description={`${year} yılı · boş alanlarda sistem varsayılanı kullanılır`}
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Vazgeç</Button><Button onClick={save} loading={busy} disabled={!edit.userId}>Kaydet</Button></div>}>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                        {!edit.id && (
                            <label className="col-span-2">
                                <span className="mb-1 block font-medium">Kullanıcı (kontrol yürütme izni olan aktif kullanıcılar)</span>
                                <select value={edit.userId} onChange={(e) => setEdit({ ...edit, userId: e.target.value })} className="w-full rounded-md border border-slate-300 px-2 py-1.5">
                                    <option value="">Seçiniz…</option>
                                    {candidates.filter((c) => !memberOf(c.id)).map((c) => <option key={c.id} value={c.id}>{c.firstName} {c.lastName} — {c.email}</option>)}
                                </select>
                            </label>
                        )}
                        <label><span className="mb-1 block font-medium">Rolü / unvanı</span><input value={edit.roleTitle ?? ''} onChange={(e) => setEdit({ ...edit, roleTitle: e.target.value })} className="w-full rounded-md border border-slate-300 px-2 py-1.5" maxLength={120} /></label>
                        <label><span className="mb-1 block font-medium">Durum</span><select value={edit.isActive === false ? '0' : '1'} onChange={(e) => setEdit({ ...edit, isActive: e.target.value === '1' })} className="w-full rounded-md border border-slate-300 px-2 py-1.5"><option value="1">Aktif</option><option value="0">Pasif (kapasite 0)</option></select></label>
                        {([['dailyHours', 'Günlük çalışma saati', 'GUNLUK_SAAT'], ['leaveDays', 'Yıllık izin (gün)', 'IZIN'], ['trainingDays', 'Eğitim (gün)', 'EGITIM']] as const).map(([k, l, s]) => (
                            <label key={k}><span className="mb-1 block font-medium">{l}</span>
                                <input type="number" min={0} step={0.5} value={edit[k] ?? ''} placeholder={`Varsayılan: ${data.sys[s]}`} onChange={(e) => setEdit({ ...edit, [k]: e.target.value === '' ? null : Number(e.target.value) })} className="w-full rounded-md border border-slate-300 px-2 py-1.5" /></label>
                        ))}
                        {RATE_FIELDS.map(([k, l, s]) => (
                            <label key={k}><span className="mb-1 block font-medium">{l}</span>
                                <input type="number" min={0} max={100} step={1} value={edit[k] == null ? '' : Math.round(Number(edit[k]) * 1000) / 10} placeholder={`Varsayılan: %${Math.round(Number(data.sys[s]) * 100)}`}
                                    onChange={(e) => setEdit({ ...edit, [k]: e.target.value === '' ? null : Number(e.target.value) / 100 })} className="w-full rounded-md border border-slate-300 px-2 py-1.5" /></label>
                        ))}
                        <fieldset className="col-span-2">
                            <legend className="mb-1 font-medium">Otomatik atamada tercih edilecek kontrol alanları</legend>
                            <div className="flex max-h-40 flex-wrap gap-2 overflow-auto rounded-md border border-slate-200 p-2">
                                {(data.lookups.params.ALAN ?? []).map((a) => (
                                    <label key={a.code} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={(edit.areaCodes ?? []).includes(a.code)}
                                        onChange={(e) => setEdit({ ...edit, areaCodes: e.target.checked ? [...(edit.areaCodes ?? []), a.code] : (edit.areaCodes ?? []).filter((x) => x !== a.code) })} />{a.name}</label>
                                ))}
                            </div>
                        </fieldset>
                    </div>
                </Modal>
            )}
            {remove && <ConfirmDialog open onClose={() => setRemove(null)} onConfirm={doRemove} title="Ekipten çıkar" message={`${remove.user.firstName} ${remove.user.lastName} ${year} ekibinden çıkarılacak. Atandığı kontrollerin iş yükü “atanmamış” görünecek. Kullanıcı hesabı etkilenmez.`} confirmLabel="Çıkar" variant="danger" />}
            {assign && data && (
                <Modal open size="full" onClose={() => setAssign(null)} title={assign.mode === 'missing' ? 'Eksik atamalar için öneri' : 'Tüm kontroller için yeniden dağıtım önerisi'}
                    description="İş yükü büyükten küçüğe; kontrol alanı tercihi eşleşen ve yük/kapasite oranı en düşük ekip üyesi seçilir. İkinci kontrolcü birinciden farklıdır."
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setAssign(null)}>Vazgeç</Button><Button onClick={applyAssign} loading={busy}>Taslağa uygula</Button></div>}>
                    <SimpleTable maxHeight={480} dense head={['Kontrol', 'Mevcut 1. kontrolcü', 'Önerilen 1.', 'Mevcut 2. kontrolcü', 'Önerilen 2.']}
                        rows={assign.items.map((i) => { const r = data.rows.find((x) => x.controlId === i.controlId)!; return [r.code, names.staffName(r.assigneeId), <b key="a">{names.staffName(i.assigneeId)}</b>, r.unit.ik > 0 ? names.staffName(r.secondControllerId) : '—', i.secondControllerId ? <b key="b">{names.staffName(i.secondControllerId)}</b> : '—']; })} />
                </Modal>
            )}
        </>
    );
}
