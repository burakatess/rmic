'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import planningApi from '@/lib/planning-api';
import { Button, Modal, Tabs } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { PlanningGate, PlanningHeader, WarningsPanel } from '@/components/controls/planning/PlanningChrome';
import { PlanFilterBar, usePlanFilter } from '@/components/controls/planning/PlanningFilters';
import { MONTHS } from '@/components/controls/planning/planning-format';
import { changesToItems, generationStatus, liveKpis, missingFields, movedMonths, planningStatus, saveBlockers, simulateRow, testMonths, type Changes, type RowChange } from '@/components/controls/calendar/calendar-model';
import { PlanCalendarTable } from '@/components/controls/calendar/PlanCalendarTable';
import { CalendarKpis } from '@/components/controls/calendar/CalendarKpis';
import { CalendarWorkflowBar } from '@/components/controls/calendar/CalendarWorkflowBar';
import { GenerateTestsModal } from '@/components/controls/calendar/GenerateTestsModal';
import { CalendarAnalysisViews } from '@/components/controls/calendar/CalendarAnalysisViews';
import { CalendarSettingsModal } from '@/components/controls/calendar/CalendarSettingsModal';
import { PlanDecisionHistory, PlanRevisionList } from '@/components/controls/AnnualPlanLifecycle';
import type { AnnualPlanWorkspace } from '@/types/annual-plan';
import type { MonthAssignment, PlanRow } from '@/types/planning';

const EDITABLE_STATUSES = [null, 'OPEN', 'CHANGES_REQUESTED', 'APPLIED'];
type StatusFilter = '' | 'NOT_PLANNED' | 'INCOMPLETE' | 'PENDING' | 'NOT_GENERATED' | 'UNSAVED';

/**
 * Yıllık Kontrol Takvimi (spec 6–7, 9–10). Kontrollerin ay dağılımı sürükle-bırakla planlanır, kontrolcüler atanır,
 * iş yükü ve kapasite anlık simüle edilir; değişiklikler Kaydet ile taslağa yazılır. Onaylanan plandan
 * "Kontrol Testlerini Üret" (tümü) veya "Seçili Kontrollerin Testlerini Üret" ile operasyonel testler oluşturulur.
 */
export default function CalendarPage() {
    const { data, year, names, reload, mode, setMode } = usePlanning();
    const { user, hasPermission } = useAuth();
    const toast = useToast();
    const [tab, setTab] = useState('plan');
    const [changes, setChanges] = useState<Changes>({});
    const [undo, setUndo] = useState<Changes[]>([]);
    const [redo, setRedo] = useState<Changes[]>([]);
    const [selected, setSelected] = useState<Set<string>>(() => new Set());
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
    const [workspace, setWorkspace] = useState<AnnualPlanWorkspace | null>(null);
    const [busy, setBusy] = useState(false);
    const [generate, setGenerate] = useState<{ controlIds?: string[] } | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [discardOpen, setDiscardOpen] = useState(false);
    const [note, setNote] = useState<{ kind: 'approve' | 'changes'; text: string } | null>(null);
    const [bulk, setBulk] = useState<{ assigneeId: string; secondControllerId: string } | null>(null);
    const [assignmentRow, setAssignmentRow] = useState<PlanRow>();
    const [assignment, setAssignment] = useState<MonthAssignment>({ month: 1, assigneeId: '', secondControllerId: '' });
    const [retrospective, setRetrospective] = useState<{ row: PlanRow; reason: string }>();
    const [settingsRow, setSettingsRow] = useState<PlanRow>();
    const [showHistory, setShowHistory] = useState(false);
    const { f, setF, rows: filteredBase } = usePlanFilter({ scope: 'all' });

    const loadWorkspace = useCallback(async () => {
        try { setWorkspace(await api.getAnnualPlanWorkspace(year, { scope: 'ORG', pageSize: 1 })); } catch { setWorkspace(null); }
    }, [year]);
    useEffect(() => { void loadWorkspace(); }, [loadWorkspace, data]);
    useEffect(() => { setChanges({}); setUndo([]); setRedo([]); setSelected(new Set()); setSettingsRow(undefined); setShowHistory(false); }, [year]);
    // Takvim her zaman etkin planla (taslak dahil) çalışır; diğer veri kaynakları analiz ekranlarındadır.
    useEffect(() => { if (mode !== 'plan') setMode('plan'); }, [mode, setMode]);

    const unsaved = Object.keys(changes).length;
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved]);

    const canWrite = hasPermission('control:*');
    const status = workspace?.draftStatus ?? data?.yearInfo.planStatus ?? null;
    const editable = !!data && mode === 'plan' && canWrite && data.yearInfo.yearStatus !== 'ARCHIVED' && EDITABLE_STATUSES.includes(status as any);
    const baseById = useMemo(() => new Map((data?.rows ?? []).map(row => [row.controlId, row])), [data]);
    const simulatedAll = useMemo(() => (data?.rows ?? []).map(row => simulateRow(row, changes[row.controlId])), [data, changes]);
    const simulatedById = useMemo(() => new Map(simulatedAll.map(row => [row.controlId, row])), [simulatedAll]);
    const rows = useMemo(() => filteredBase.map(row => simulatedById.get(row.controlId)!).filter(row => {
        if (!statusFilter) return true;
        if (statusFilter === 'NOT_GENERATED') return row.inScope && generationStatus(row).status !== 'DONE';
        // Eksik: kaydedilmemiş olsa da planda olup kontrolcüsü/ayı/süresi eksik her kontrol.
        if (statusFilter === 'INCOMPLETE') return row.inScope && missingFields(row).length > 0;
        return planningStatus(row, !!changes[row.controlId]) === statusFilter;
    }), [filteredBase, simulatedById, statusFilter, changes]);
    const threshold = Number(data?.sys?.E4 ?? 1);
    const live = useMemo(() => liveKpis(simulatedAll, data?.monthly ?? [], data?.staff ?? [], threshold), [simulatedAll, data, threshold]);
    const saved = useMemo(() => liveKpis(data?.rows ?? [], data?.monthly ?? [], data?.staff ?? [], threshold), [data, threshold]);
    const pendingIds = useMemo(() => (data?.rows ?? []).filter(row => row.inDraft && !row.draftApplied).map(row => row.controlId), [data]);
    const selectedPending = [...selected].filter(id => pendingIds.includes(id));

    const change = (controlId: string, patch: RowChange) => changeMany({ [controlId]: patch });
    /** Birden çok satır değişikliği tek geri-al adımı olarak uygulanır; patch null ise satırın değişikliği silinir. */
    const changeMany = (patches: Record<string, RowChange | null>) => {
        setUndo(history => [...history.slice(-49), changes]);
        setRedo([]);
        setChanges(current => {
            const next = { ...current };
            for (const [controlId, patch] of Object.entries(patches)) {
                if (patch === null) { delete next[controlId]; continue; }
                next[controlId] = { ...current[controlId], ...patch };
                const base = baseById.get(controlId);
                const merged = next[controlId];
                if (merged.months === undefined) delete merged.months;
                // Başlangıç değerine dönen alanları temizle (gereksiz "kaydedilmedi" durumu kalmasın).
                const originalMonths = merged.preview?.months ?? base?.months;
                if (merged.months && originalMonths?.join() === [...merged.months].sort((a, b) => a - b).join()) delete merged.months;
                if (base && merged.assigneeId !== undefined && merged.assigneeId === base.assigneeId) delete merged.assigneeId;
                if (base && merged.secondControllerId !== undefined && merged.secondControllerId === base.secondControllerId) delete merged.secondControllerId;
                if (!Object.keys(merged).length) delete next[controlId];
            }
            return next;
        });
    };
    const onMove = (row: PlanRow, from: number, to: number) => {
        change(row.controlId, { months: movedMonths(row.frequency, row.months.length ? row.months : testMonths(row), from, to) });
    };
    const onAssign = (row: PlanRow, field: 'assigneeId' | 'secondControllerId', userId: string | null) => change(row.controlId, { [field]: userId });
    const replay = (back: boolean) => {
        const stack = back ? undo : redo;
        const target = stack.at(-1);
        if (target === undefined) return;
        if (back) { setUndo(stack.slice(0, -1)); setRedo(r => [...r, changes]); } else { setRedo(stack.slice(0, -1)); setUndo(u => [...u, changes]); }
        setChanges(target);
    };

    const write = async (items: Record<string, unknown>[], success: string) => {
        if (!data || !items.length) return false;
        setBusy(true);
        try {
            await planningApi.planDraftItems(year, data.meta.draftRevision, items);
            toast.success(success);
            await reload();
            return true;
        } catch (error) {
            toast.error('Plan kaydedilemedi', error instanceof Error ? error.message : undefined);
            return false;
        } finally { setBusy(false); }
    };
    /** Eksik kontrolcü/ay: taslak kaydedilir (kapasite ekranlarında görünsün), ama onaya gönderilmez ve test üretilmez. */
    const warnIncomplete = (title: string, entries: { code: string; missing: string[] }[]) => {
        const sample = entries.slice(0, 3).map(entry => `${entry.code} (${entry.missing.join(', ')})`).join('; ');
        toast.error(title, `${entries.length} kontrolde eksik bilgi var: ${sample}${entries.length > 3 ? ' ve diğerleri' : ''}. Eksik satırlar listelendi.`);
        setStatusFilter('INCOMPLETE');
    };
    const save = async () => {
        const incomplete = saveBlockers(simulatedAll, changes);
        if (await write(changesToItems(baseById, changes), `${unsaved} kontrolün planlaması taslağa kaydedildi`)) {
            setChanges({}); setUndo([]); setRedo([]);
            if (incomplete.length) toast.warning('Taslakta eksik bilgi var', `${incomplete.length} kontrolde kontrolcü veya ay eksik. Taslak kaydedildi; bu kontroller tamamlanmadan plan onaya gönderilemez ve testleri üretilmez.`);
        }
    };
    // Plana al kaydetmez: kontroller simülasyona girer, kontrolcüler seçilip Kaydet ile birlikte taslağa yazılır.
    const setScope = async (inScope: boolean) => {
        if (inScope) {
            const ids = [...selected].filter(id => !simulatedById.get(id)?.inScope);
            if (!ids.length) return;
            changeMany(Object.fromEntries(ids.map(id => [id, { scopeIn: true }])));
            setSelected(new Set());
            if (f.scope === 'out') setF({ ...f, scope: 'all' });
            if (statusFilter === 'NOT_PLANNED') setStatusFilter('');
            toast.success(`${ids.length} kontrol plana alındı (kaydedilmedi)`, 'Birinci ve ikinci kontrolcüyü seçip Kaydet ile taslağa yazın.');
            return;
        }
        // Henüz kaydedilmemiş plana alma geri alınır; kayıtlı plandaki kontroller taslaktan çıkarılır.
        const local = [...selected].filter(id => changes[id]?.scopeIn && !baseById.get(id)?.inScope);
        if (local.length) changeMany(Object.fromEntries(local.map(id => [id, null])));
        const ids = [...selected].filter(id => !local.includes(id) && baseById.get(id)?.inScope);
        if (ids.length && !(await write(ids.map(controlId => ({ controlId, inScope: false })), `${ids.length} kontrol plandan çıkarılacak`))) return;
        setSelected(new Set());
    };
    const applyBulk = () => {
        if (!bulk) return;
        setUndo(history => [...history.slice(-49), changes]);
        setRedo([]);
        setChanges(current => {
            const next = { ...current };
            for (const id of selected) {
                const row = simulatedById.get(id);
                if (!row?.inScope) continue;
                next[id] = { ...next[id], ...(bulk.assigneeId && { assigneeId: bulk.assigneeId }), ...(bulk.secondControllerId && { secondControllerId: bulk.secondControllerId }) };
            }
            return next;
        });
        setBulk(null);
    };

    const workflow = async (kind: 'approve' | 'changes', text: string) => {
        if (!workspace) return;
        setBusy(true);
        try {
            if (kind === 'approve') await api.approveAnnualPlan(year, workspace.draftRevision, text || undefined);
            if (kind === 'changes') await api.requestAnnualPlanChanges(year, workspace.draftRevision, text);
            toast.success({ approve: 'Plan onaylandı — testler üretilebilir', changes: 'Plan düzenlemeye açıldı' }[kind]);
            setNote(null);
            await reload();
        } catch (error) {
            toast.error('İşlem tamamlanamadı', error instanceof Error ? error.message : undefined);
        } finally { setBusy(false); }
    };

    const discardDraft = async () => {
        setBusy(true);
        try {
            await api.discardAnnualPlanDraft(year);
            setChanges({}); setUndo([]); setRedo([]); setSelected(new Set()); setDiscardOpen(false);
            await reload();
            toast.success('Taslak geri alındı');
        } catch (error) {
            toast.error('Taslak geri alınamadı', error instanceof Error ? error.message : undefined);
        } finally { setBusy(false); }
    };

    const saveAssignment = async (clear: boolean) => {
        if (!assignmentRow) return;
        const monthAssignments = (assignmentRow.monthAssignments ?? []).filter(entry => entry.month !== assignment.month);
        if (!clear) monthAssignments.push(assignment);
        if (await write([{ controlId: assignmentRow.controlId, inScope: true, monthAssignments }], `Aya özel kontrolcü kaydedildi · ${MONTHS[assignment.month - 1]}`)) setAssignmentRow(undefined);
    };
    const saveRetrospective = async (reason: string | null) => {
        if (!retrospective) return;
        if (await write([{ controlId: retrospective.row.controlId, inScope: true, retrospectiveReason: reason }], reason ? 'Geçmiş dönem isteği taslağa alındı' : 'Geçmiş dönem isteği kaldırıldı')) setRetrospective(undefined);
    };

    const approved = workspace?.draftStatus === 'APPROVED';
    const teamOptions = (data?.staff ?? []).filter(person => person.isActive && person.teamMember);

    return (
        <>
            <PlanningHeader showMode={false} title="Yıllık Kontrol Takvimi"
                description="Kontrollerin aylara dağılımını sürükle-bırakla planlayın, kontrolcüleri atayın, iş yükünü anlık izleyin ve onaylı plandan kontrol testlerini üretin."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => replay(true)} disabled={!undo.length || busy}>Geri al</Button>
                        <Button size="sm" variant="outline" onClick={() => replay(false)} disabled={!redo.length || busy}>Yeniden uygula</Button>
                        <Button size="sm" variant="outline" onClick={() => { setChanges({}); setUndo([]); setRedo([]); }} disabled={!unsaved || busy}>İptal</Button>
                        <Button size="sm" onClick={save} loading={busy} disabled={!unsaved || !editable} data-testid="calendar-save">Kaydet{unsaved ? ` (${unsaved})` : ''}</Button>
                        <span className="mx-1 h-6 w-px bg-slate-200" />
                        <Button size="sm" variant="success" disabled={!approved || busy || unsaved > 0} onClick={() => setGenerate({})} data-testid="generate-all"
                            title={!approved ? 'Testler onaylı plandan üretilir' : unsaved ? 'Önce değişiklikleri kaydedin' : undefined}>Kontrol Testlerini Üret</Button>
                        {selected.size > 0 && (
                            <Button size="sm" variant="success" disabled={!approved || busy || unsaved > 0 || selectedPending.length === 0} data-testid="generate-selected"
                                title={selectedPending.length === 0 ? 'Seçili kontrollerde onaylı ve testi üretilmemiş plan yok' : undefined}
                                onClick={() => setGenerate({ controlIds: selectedPending })}>
                                {selected.size === 1 ? 'Yalnızca Seçili Kontrolün Testlerini Üret' : `Seçili Kontrollerin Testlerini Üret (${selectedPending.length})`}
                            </Button>
                        )}
                        {hasPermission('control:test') && <Link href={`/controls/annual-plan?year=${year}&month=all`}
                            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-slate-50">Kontrol Testlerine Git</Link>}
                    </div>
                } />
            <PlanningGate>
                {data && (
                    <div className="space-y-4">
                        <WarningsPanel max={3} />
                        <CalendarWorkflowBar workspace={workspace} pendingCount={pendingIds.length} busy={busy || unsaved > 0}
                            incomplete={live.incomplete}
                            onSubmit={() => {
                                const blockers = simulatedAll.filter(row => row.inScope && missingFields(row).length).map(row => ({ code: row.code, missing: missingFields(row) }));
                                if (blockers.length) warnIncomplete('Onaya gönderilemez — kontrolcü ve aylar belirlenmeli', blockers);
                                else setSubmitting(true);
                            }} onApprove={() => setNote({ kind: 'approve', text: '' })} onRequestChanges={() => setNote({ kind: 'changes', text: '' })} />
                        {workspace && <div>
                            <button type="button" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}
                                className="text-xs font-semibold text-blue-700 hover:underline">Onay ve revizyon geçmişi</button>
                            {editable && pendingIds.length > 0 && <button type="button" onClick={() => setDiscardOpen(true)} disabled={busy}
                                className="ml-4 text-xs font-semibold text-slate-600 hover:underline">Kaydedilmiş taslağı geri al</button>}
                            {showHistory && <div className="mt-2 space-y-2">
                                <PlanDecisionHistory year={year} refreshKey={`${workspace.draftStatus}:${workspace.draftRevision}:${workspace.draftLastAppliedAt ?? ''}`} />
                                <PlanRevisionList year={year} refreshKey={`${workspace.draftStatus}:${workspace.draftRevision}`} />
                            </div>}
                        </div>}
                        {unsaved > 0 && <p className="text-xs text-violet-700">Kaydedilmemiş {unsaved} değişiklik var. Onaya göndermeden ve test üretmeden önce kaydedin.</p>}
                        <Tabs activeTab={tab} onChange={setTab} tabs={[{ key: 'plan', label: 'Planlama tablosu' }, { key: 'analysis', label: 'Analiz görünümleri' }]} />
                        {tab === 'plan' ? (
                            <>
                                <CalendarKpis live={live} saved={saved} sys={data.sys} unsaved={unsaved} dirName={names.dir} />
                                <div className="flex flex-wrap items-end gap-3">
                                    <PlanFilterBar f={f} setF={setF} count={rows.length} showScope />
                                    <label className="text-sm text-slate-600">
                                        <select aria-label="Planlama durumu" value={statusFilter} onChange={event => setStatusFilter(event.target.value as StatusFilter)}
                                            className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm">
                                            <option value="">Tüm planlama durumları</option>
                                            <option value="NOT_PLANNED">Planlanmadı</option>
                                            <option value="INCOMPLETE">Eksik (kontrolcü/takvim/süre)</option>
                                            <option value="PENDING">Onay bekleyen değişiklik</option>
                                            <option value="UNSAVED">Kaydedilmedi</option>
                                            <option value="NOT_GENERATED">Testi üretilmemiş</option>
                                        </select>
                                    </label>
                                </div>
                                {selected.size > 0 && editable && (
                                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                                        <b>{selected.size} kontrol seçildi</b>
                                        <Button size="xs" variant="outline" onClick={() => setBulk({ assigneeId: '', secondControllerId: '' })}>Toplu kontrolcü ata</Button>
                                        <Button size="xs" variant="outline" onClick={() => setScope(true)} disabled={busy}>Plana al</Button>
                                        <Button size="xs" variant="outline" onClick={() => setScope(false)} disabled={busy}>Plandan çıkar</Button>
                                        <button type="button" className="ml-auto text-blue-700 hover:underline" onClick={() => setSelected(new Set())}>Seçimi temizle</button>
                                    </div>
                                )}
                                {editable && teamOptions.length === 0 && (
                                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                        {year} Ekip ve Kapasite Planında kişi yok; bu yüzden kontrolcü listeleri boş. Önce{' '}
                                        <Link href="/controls/planning/team" className="font-semibold underline">Ekip ve Kapasite Planı</Link>{' '}
                                        ekranında ekibi tanımlayın. Taslak kontrolcüsüz kaydedilebilir, ama kontrolcüler seçilmeden plan onaya gönderilemez ve testleri üretilmez.
                                    </p>
                                )}
                                {!editable && <p className="text-xs text-slate-500">{!canWrite ? 'Planı görüntüleme yetkiniz var; değişiklik yapamazsınız.' : status === 'PENDING_APPROVAL' ? 'Plan onay beklerken düzenlenemez.' : status === 'APPROVED' ? 'Onaylı plan düzenlenemez; değişiklik için “Düzeltme iste”.' : 'Plan bu durumda düzenlenemez.'}</p>}
                                <PlanCalendarTable year={year} rows={rows} changes={changes} editable={editable} selected={selected} onSelect={setSelected}
                                    onMove={onMove} onAssign={onAssign} staff={data.staff} names={{ dir: names.dir, unit: names.unit, staffName: names.staffName }}
                                    onEditSettings={setSettingsRow}
                                    overMonths={live.overMonths} storageKey={user?.id ?? 'default'}
                                    onMonthAssignments={row => { setAssignmentRow(row); setAssignment(row.monthAssignments?.[0] ?? { month: testMonths(row)[0] ?? 1, assigneeId: row.assigneeId ?? '', secondControllerId: row.secondControllerId ?? '' }); }}
                                    onRetrospective={row => setRetrospective({ row, reason: row.retrospectiveReason ?? '' })} />
                                <p className="text-xs text-slate-500">
                                    Kesik çerçeve: planlanan, testi henüz üretilmemiş ay. Mavi (T1, T2…): üretilmiş test. Mor: taşınacak üretilmiş test (kodu korunur, yeni test açılmaz). Yeşil kilit: çalışması başlamış/tamamlanmış test (taşınamaz).
                                    Dönemsel kontrolde kutucuklar birlikte taşınır ve aralık korunur (3 aylık: Oca–Nis–Tem–Eki, 6 aylık: Oca–Tem). Yıllık kontrolde tek kutucuk vardır.
                                    Günlük/haftalık/aylık kontrolde her ay bir test üretilir. Kontrolcüsü veya ayı eksik kontroller taslağa kaydedilebilir; tamamlanmadan plan onaya gönderilemez ve testleri üretilmez.
                                </p>
                            </>
                        ) : <CalendarAnalysisViews rows={filteredBase} />}
                    </div>
                )}
            </PlanningGate>

            {settingsRow && <CalendarSettingsModal year={year} row={settingsRow} change={changes[settingsRow.controlId]}
                onClose={() => setSettingsRow(undefined)}
                onApply={patch => {
                    change(settingsRow.controlId, patch);
                    if (!settingsRow.inScope) {
                        if (f.scope === 'out') setF({ ...f, scope: 'all' });
                        if (statusFilter === 'NOT_PLANNED') setStatusFilter('UNSAVED');
                    }
                    setSettingsRow(undefined);
                }} />}

            {generate && workspace && (
                <GenerateTestsModal year={year} revision={workspace.draftRevision} controlIds={generate.controlIds} rows={baseById}
                    onClose={() => setGenerate(null)} onDone={async () => { setGenerate(null); setSelected(new Set()); await reload(); }} />
            )}
            {submitting && workspace && <GenerateTestsModal submitting year={year} revision={workspace.draftRevision} rows={baseById}
                onClose={() => setSubmitting(false)} onDone={async () => { setSubmitting(false); await reload(); }} />}
            {discardOpen && <Modal open onClose={() => { if (!busy) setDiscardOpen(false); }} title="Kaydedilmiş taslağı geri al"
                footer={<div className="flex justify-end gap-2">
                    <Button variant="outline" disabled={busy} onClick={() => setDiscardOpen(false)}>Vazgeç</Button>
                    <Button loading={busy} onClick={discardDraft}>Taslağı geri al</Button>
                </div>}><p className="text-sm text-slate-600">{year} yılına ait taslak değişiklikleri geri alınacak. Üretilmiş testler korunur.</p></Modal>}

            {note && (
                <Modal open onClose={() => { if (!busy) setNote(null); }}
                    title={{ approve: 'Planı onayla', changes: 'Düzeltme iste' }[note.kind]}
                    description={note.kind === 'approve' ? 'Onaylanan planın değişmez bir revizyonu saklanır.' : 'Plan yeniden düzenlemeye açılır.'}
                    footer={<div className="flex justify-end gap-2">
                        <Button variant="outline" onClick={() => setNote(null)} disabled={busy}>Vazgeç</Button>
                        <Button loading={busy} disabled={note.kind === 'changes' && note.text.trim().length < 3} onClick={() => workflow(note.kind, note.text.trim())}>
                            {{ approve: 'Onayla', changes: 'Düzeltme iste' }[note.kind]}
                        </Button>
                    </div>}>
                    <label className="block text-sm">{note.kind === 'changes' ? 'Gerekçe' : 'Not (isteğe bağlı)'}
                        <textarea rows={3} maxLength={1000} value={note.text} onChange={event => setNote({ ...note, text: event.target.value })}
                            className="mt-1 block w-full rounded border border-slate-300 p-2" />
                    </label>
                </Modal>
            )}

            {bulk && (
                <Modal open onClose={() => setBulk(null)} title={`${selected.size} kontrole toplu kontrolcü ata`}
                    description="Boş bırakılan alan değişmez. Değişiklik simülasyona yansır; Kaydet ile taslağa yazılır."
                    footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setBulk(null)}>Vazgeç</Button>
                        <Button onClick={applyBulk} disabled={(!bulk.assigneeId && !bulk.secondControllerId) || (!!bulk.assigneeId && bulk.assigneeId === bulk.secondControllerId)}>Uygula</Button></div>}>
                    {(['assigneeId', 'secondControllerId'] as const).map((key, index) => (
                        <label key={key} className="mb-3 block text-sm">{index + 1}. kontrolcü
                            <select className="mt-1 block w-full rounded border border-slate-300 p-2" value={bulk[key]} onChange={event => setBulk({ ...bulk, [key]: event.target.value })}>
                                <option value="">Değiştirme</option>
                                {teamOptions.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
                            </select>
                        </label>
                    ))}
                    {teamOptions.length === 0 && <p className="text-xs text-amber-700">{year} Ekip ve Kapasite Planında kişi yok. Önce ekibi tanımlayın.</p>}
                </Modal>
            )}

            {assignmentRow && (
                <Modal open onClose={() => { if (!busy) setAssignmentRow(undefined); }} title={`${assignmentRow.code} · Aya özel kontrolcüler`}
                    description="Belirli bir ayın testi için yıllık atamadan farklı kontrolcü. Test üretilirken bu atama esas alınır."
                    footer={<div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" onClick={() => setAssignmentRow(undefined)} disabled={busy}>Vazgeç</Button>
                        <Button variant="outline" onClick={() => saveAssignment(true)} disabled={busy || !assignmentRow.monthAssignments?.some(row => row.month === assignment.month)}>Yıl atamasına dön</Button>
                        <Button onClick={() => saveAssignment(false)} loading={busy} disabled={!assignment.assigneeId || !assignment.secondControllerId || assignment.assigneeId === assignment.secondControllerId}>Kaydet</Button>
                    </div>}>
                    <div className="space-y-3">
                        <label className="block text-sm">Ay
                            <select className="mt-1 block w-full rounded border border-slate-300 p-2" value={assignment.month}
                                onChange={event => { const month = Number(event.target.value); setAssignment(assignmentRow.monthAssignments?.find(e => e.month === month) ?? { month, assigneeId: assignmentRow.assigneeId ?? '', secondControllerId: assignmentRow.secondControllerId ?? '' }); }}>
                                {testMonths(assignmentRow).map(month => <option key={month} value={month}>{MONTHS[month - 1]}</option>)}
                            </select>
                        </label>
                        {(['assigneeId', 'secondControllerId'] as const).map((key, index) => (
                            <label key={key} className="block text-sm">{index + 1}. kontrolcü
                                <select className="mt-1 block w-full rounded border border-slate-300 p-2" value={assignment[key]} onChange={event => setAssignment(previous => ({ ...previous, [key]: event.target.value }))}>
                                    <option value="">Kontrolcü seçin</option>
                                    {teamOptions.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
                                </select>
                            </label>
                        ))}
                    </div>
                </Modal>
            )}

            {retrospective && (
                <Modal open onClose={() => { if (!busy) setRetrospective(undefined); }} title={`${retrospective.row.code} · Geçmiş dönem isteği`}
                    description="Geçmiş aylara otomatik test oluşturulmaz. Gerekçeli istek planla birlikte onaya gider; onaydan sonra geçmiş dönem testleri üretilebilir."
                    footer={<div className="flex justify-end gap-2">
                        {retrospective.row.retrospectiveReason && <Button variant="outline" disabled={busy} onClick={() => saveRetrospective(null)}>İsteği kaldır</Button>}
                        <Button loading={busy} disabled={retrospective.reason.trim().length < 10} onClick={() => saveRetrospective(retrospective.reason.trim())}>Kaydet</Button>
                    </div>}>
                    <label className="block text-sm">Gerekçe (en az 10 karakter)
                        <textarea className="mt-1 block w-full rounded border border-slate-300 p-2" rows={3} maxLength={1000}
                            value={retrospective.reason} onChange={event => setRetrospective({ ...retrospective, reason: event.target.value })} />
                    </label>
                </Modal>
            )}
        </>
    );
}
