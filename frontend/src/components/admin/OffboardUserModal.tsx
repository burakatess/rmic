'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import api, { ApiError } from '@/lib/api';
import { Button, Modal, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';

/**
 * Kullanıcı ayrılışı: üzerindeki açık işleri (aksiyon/kontrol/risk sahipliği, kontrolcülükler…) başka
 * kişilere devret, ardından kullanıcıyı pasifleştir veya sil. Görev ayrılığı nedeniyle devralana
 * geçemeyen kayıtlar tek tek listelenir; kayıt kayıt veya toplu seçimle başka kişiye devredilir.
 * Silme: geçmişi olmayan kullanıcı tamamen kaldırılır; geçmişi olan "silindi" olarak işaretlenir
 * (listelerden çıkar, adı geçmiş kayıtlarda kalır). Kurallar backend'de; bu pencere önizler.
 */
export interface OffboardCandidate { id: string; name: string; roleLabel: string; priority: number }

interface ConflictRecord { key: string; id: string; label: string; overrideUserId: string | null; conflict: boolean }
interface PlanCategory {
    key: string; label: string; count: number;
    targetUserId: string | null; targetName: string | null;
    conflicts: number; conflictRecords: ConflictRecord[]; warning: string | null;
}
interface Plan {
    user: { id: string; name: string; role: string; isActive: boolean };
    categories: PlanCategory[];
    totalOpen: number;
    errors: string[];
    canHardDelete: boolean;
}

const clean = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => !!v));

export function OffboardUserModal({ user, candidates, onClose, onDone }: {
    user: { id: string; firstName: string; lastName: string };
    candidates: OffboardCandidate[];
    onClose: () => void;
    onDone: () => void;
}) {
    const { success, error: showError } = useToast();
    const [target, setTarget] = useState('');
    const [overrides, setOverrides] = useState<Record<string, string>>({});
    const [recordOverrides, setRecordOverrides] = useState<Record<string, string>>({});
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bulkTarget, setBulkTarget] = useState<Record<string, string>>({});
    const [reason, setReason] = useState('');
    const [plan, setPlan] = useState<Plan | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const seq = useRef(0);

    const body = useCallback(() => {
        const b: Record<string, unknown> = {};
        if (target) b.targetUserId = target;
        const ov = clean(overrides);
        if (Object.keys(ov).length) b.overrides = ov;
        const rov = clean(recordOverrides);
        if (Object.keys(rov).length) b.recordOverrides = rov;
        return b;
    }, [target, overrides, recordOverrides]);

    const loadPlan = useCallback(async () => {
        const my = ++seq.current;
        try {
            const res = await api.request<Plan>(`/admin/users/${user.id}/offboard-preview`, { method: 'POST', body: body() });
            if (my === seq.current) { setPlan(res); setLoadError(null); }
        } catch (e) {
            if (my === seq.current) setLoadError(e instanceof ApiError ? e.message : 'İş yükü yüklenemedi.');
        }
    }, [user.id, body]);
    useEffect(() => { loadPlan(); }, [loadPlan]);

    const name = `${user.firstName} ${user.lastName}`.trim();
    const cats = plan?.categories ?? [];
    const missing = cats.some(c => !c.targetUserId);
    const conflicted = cats.reduce((a, c) => a + c.conflicts, 0);
    const blocked = !plan || busy || plan.errors.length > 0 || missing || conflicted > 0;
    const others = candidates.filter(c => c.id !== user.id).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'tr'));
    const nameOf = (id: string | null | undefined) => others.find(o => o.id === id)?.name ?? '';
    const hasWork = !!plan && plan.totalOpen > 0;

    const toggle = (key: string) => setSelected(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    const toggleAll = (records: ConflictRecord[], on: boolean) => setSelected(s => {
        const n = new Set(s); for (const r of records) { if (on) n.add(r.key); else n.delete(r.key); } return n;
    });
    const applyBulk = (records: ConflictRecord[], catKey: string) => {
        const t = bulkTarget[catKey];
        if (!t) return;
        const keys = records.filter(r => selected.has(r.key)).map(r => r.key);
        setRecordOverrides(o => ({ ...o, ...Object.fromEntries(keys.map(k => [k, t])) }));
        setSelected(s => { const n = new Set(s); keys.forEach(k => n.delete(k)); return n; });
    };

    const run = async (mode: 'DEACTIVATE' | 'DELETE') => {
        setBusy(true);
        try {
            type Res = { transferred?: { count: number }[]; hardDeleted?: boolean };
            const res: Res = !hasWork && mode === 'DELETE'
                ? await api.request<Res>(`/admin/users/${user.id}`, { method: 'DELETE' })
                : await api.request<Res>(`/admin/users/${user.id}/offboard`, {
                    method: 'POST', body: { ...(hasWork ? body() : {}), mode, ...(reason.trim() ? { reason: reason.trim() } : {}) },
                });
            const moved = (res.transferred ?? []).reduce((a, t) => a + t.count, 0);
            const movedText = moved ? `${moved} açık iş devredildi. ` : '';
            if (mode === 'DELETE') {
                success('Kullanıcı silindi', `${movedText}${res.hardDeleted ? 'Geçmişi olmadığı için kayıt tamamen kaldırıldı.' : 'Listelerden kaldırıldı; adı geçmiş kayıtlarda korunuyor.'}`);
            } else {
                success('Kullanıcı pasifleştirildi', `${movedText}Oturumları kapatıldı.`);
            }
            onDone();
        } catch (e) {
            showError('İşlem yapılamadı', e instanceof ApiError ? e.message : 'İşlem yapılamadı.');
            setConfirmDelete(false);
            await loadPlan();
        } finally { setBusy(false); }
    };

    const candidateOptions = others.map(o => <option key={o.id} value={o.id}>{o.name} — {o.roleLabel}</option>);

    return (
        <Modal open onClose={onClose} size="xl" title={`Kullanıcı ayrılışı: ${name}`}
            description="Açık işler seçtiğiniz kişilere devredilir; ardından kullanıcı pasifleştirilir veya silinir. Kapalı işler ve geçmiş kayıtlar olduğu gibi kalır."
            footer={
                <div className="flex w-full flex-wrap items-center gap-2">
                    {confirmDelete ? (<>
                        <span className="text-xs text-red-700">
                            {plan?.canHardDelete ? 'Kayıt tamamen silinecek; geri alınamaz.' : 'Kullanıcı listelerden kaldırılacak ve giriş yapamayacak; geri alınamaz.'}
                        </span>
                        <div className="ml-auto flex gap-2">
                            <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={busy}>Vazgeç</Button>
                            <Button variant="danger" onClick={() => run('DELETE')} loading={busy} data-testid="offboard-delete-confirm">Evet, sil</Button>
                        </div>
                    </>) : (
                        <div className="ml-auto flex flex-wrap gap-2">
                            <Button variant="secondary" onClick={onClose} disabled={busy}>İptal</Button>
                            <Button variant="secondary" onClick={() => run('DEACTIVATE')} disabled={blocked} loading={busy} data-testid="offboard-submit">
                                {hasWork ? 'Devret ve Pasifleştir' : 'Pasifleştir'}
                            </Button>
                            <Button variant="danger" onClick={() => setConfirmDelete(true)} disabled={blocked} data-testid="offboard-delete">
                                {hasWork ? 'Devret ve Sil' : 'Sil'}
                            </Button>
                        </div>
                    )}
                </div>
            }>
            {loadError ? <p className="text-sm text-red-600">{loadError}</p>
                : !plan ? <p className="text-sm text-slate-500">İş yükü hesaplanıyor…</p>
                : (
                    <div className="space-y-4" data-testid="offboard-modal">
                        {!hasWork ? (
                            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                                Bu kullanıcının üzerinde açık iş yok; devir gerekmez.
                            </p>
                        ) : (<>
                            <div>
                                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="offboard-target">Tüm işleri devralacak kişi</label>
                                <select id="offboard-target" value={target} onChange={e => setTarget(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                                    <option value="">Seçin…</option>
                                    {candidateOptions}
                                </select>
                                <p className="mt-1 text-xs text-slate-500">İsterseniz aşağıda kategori bazında, görev ayrılığı çakışan kayıtlarda kayıt bazında farklı kişi seçebilirsiniz.</p>
                            </div>
                            {conflicted > 0 && (
                                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="offboard-conflict-summary">
                                    {conflicted} kayıt görev ayrılığı nedeniyle seçilen kişiye devredilemiyor. Aşağıda bu kayıtlar için başka bir kişi seçin (tek tek veya toplu).
                                </p>
                            )}
                            <div className="overflow-hidden rounded-xl border border-slate-200">
                                <table className="w-full text-sm">
                                    <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                        <tr><th className="px-3 py-2">Açık iş</th><th className="px-3 py-2 w-16 text-right">Adet</th><th className="px-3 py-2 w-[40%]">Devralan</th></tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {cats.map(c => {
                                            const recs = c.conflictRecords ?? [];
                                            const allSel = recs.length > 0 && recs.every(r => selected.has(r.key));
                                            const selCount = recs.filter(r => selected.has(r.key)).length;
                                            return (
                                                <tr key={c.key} data-testid={`offboard-cat-${c.key}`}>
                                                    <td className="px-3 py-2 align-top" colSpan={recs.length ? 3 : 1}>
                                                        <div className={recs.length ? 'flex flex-wrap items-start gap-3' : ''}>
                                                            <div className={recs.length ? 'min-w-0 flex-1' : ''}>
                                                                <div className="text-slate-800">{c.label}{recs.length > 0 && <span className="ml-2 font-semibold">{c.count}</span>}</div>
                                                                {c.warning && <div className="mt-1 text-xs text-amber-700">{c.warning}</div>}
                                                            </div>
                                                            {recs.length > 0 && (
                                                                <select aria-label={`${c.label} devralan`} value={overrides[c.key] ?? ''}
                                                                    onChange={e => setOverrides(o => ({ ...o, [c.key]: e.target.value }))}
                                                                    className="w-[40%] min-w-[200px] rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                                                                    <option value="">{target ? `Varsayılan (${nameOf(target)})` : 'Seçin…'}</option>
                                                                    {candidateOptions}
                                                                </select>
                                                            )}
                                                        </div>
                                                        {recs.length > 0 && (
                                                            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/60" data-testid={`offboard-conflicts-${c.key}`}>
                                                                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2 text-xs">
                                                                    <label className="flex items-center gap-2 font-medium text-slate-700">
                                                                        <input type="checkbox" checked={allSel} onChange={e => toggleAll(recs, e.target.checked)} aria-label="Tümünü seç" />
                                                                        {c.targetName} karşı kontrolcü olduğu için devralamaz — {recs.length} kayıt
                                                                    </label>
                                                                    <span className="ml-auto flex items-center gap-2">
                                                                        <select aria-label="Seçilenleri devralacak kişi" value={bulkTarget[c.key] ?? ''}
                                                                            onChange={e => setBulkTarget(b => ({ ...b, [c.key]: e.target.value }))}
                                                                            className="rounded-md border border-slate-300 px-2 py-1 text-xs">
                                                                            <option value="">Seçilenler için kişi…</option>
                                                                            {candidateOptions}
                                                                        </select>
                                                                        <Button size="sm" variant="secondary" disabled={!selCount || !bulkTarget[c.key]} onClick={() => applyBulk(recs, c.key)}>
                                                                            Seçilenlere uygula{selCount ? ` (${selCount})` : ''}
                                                                        </Button>
                                                                    </span>
                                                                </div>
                                                                <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
                                                                    {recs.map(r => (
                                                                        <li key={r.key} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs" data-testid="offboard-conflict-row">
                                                                            <input type="checkbox" checked={selected.has(r.key)} onChange={() => toggle(r.key)} aria-label={`${r.label} seç`} />
                                                                            <span className="min-w-0 flex-1 truncate text-slate-700" title={r.label}>{r.label}</span>
                                                                            {r.conflict
                                                                                ? <StatusBadge variant="critical">Devredilemiyor</StatusBadge>
                                                                                : <StatusBadge variant="success">{nameOf(r.overrideUserId)}</StatusBadge>}
                                                                            <select aria-label={`${r.label} devralan`} value={recordOverrides[r.key] ?? ''}
                                                                                onChange={e => setRecordOverrides(o => ({ ...o, [r.key]: e.target.value }))}
                                                                                className="w-48 rounded-md border border-slate-300 px-2 py-1 text-xs">
                                                                                <option value="">Kişi seçin…</option>
                                                                                {candidateOptions}
                                                                            </select>
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            </div>
                                                        )}
                                                    </td>
                                                    {recs.length === 0 && <>
                                                        <td className="px-3 py-2 text-right align-top font-semibold">{c.count}</td>
                                                        <td className="px-3 py-2 align-top">
                                                            <select aria-label={`${c.label} devralan`} value={overrides[c.key] ?? ''}
                                                                onChange={e => setOverrides(o => ({ ...o, [c.key]: e.target.value }))}
                                                                className={`w-full rounded-lg border px-2 py-1.5 text-sm ${!c.targetUserId ? 'border-red-300' : 'border-slate-300'}`}>
                                                                <option value="">{target ? `Varsayılan (${nameOf(target)})` : 'Seçin…'}</option>
                                                                {candidateOptions}
                                                            </select>
                                                        </td>
                                                    </>}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </>)}
                        {plan.errors.length > 0 && <p className="text-sm text-red-600">{plan.errors.join(' ')}</p>}
                        <div>
                            <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="offboard-reason">Gerekçe (isteğe bağlı)</label>
                            <input id="offboard-reason" value={reason} maxLength={500} onChange={e => setReason(e.target.value)}
                                placeholder="Örn. İşten ayrıldı, birim değişikliği"
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                        </div>
                        <p className="text-xs text-slate-500">
                            <b>Sil:</b>{' '}
                            {plan.canHardDelete
                                ? 'İşlem geçmişi olmadığı için kayıt tamamen kaldırılır.'
                                : 'İşlem geçmişi olduğu için kayıt "silindi" olarak işaretlenir: listelerden ve seçimlerden çıkar, giriş yapamaz, e-postası yeni kullanıcıya açılır; adı geçmiş kayıtlarda ve denetim izinde kalır.'}
                        </p>
                    </div>
                )}
        </Modal>
    );
}
