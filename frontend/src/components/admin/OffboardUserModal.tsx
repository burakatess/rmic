'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import api, { ApiError } from '@/lib/api';
import { Button, Modal, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';

/**
 * Kullanıcı ayrılışı: üzerindeki açık işleri (aksiyon/kontrol/risk sahipliği, kontrolcülükler…)
 * başka kişilere devret ve kullanıcıyı pasifleştir. Kalıcı silme yalnız hiç geçmişi olmayan
 * kullanıcıya açılır — denetim izi korunur (SPK/KVKK). Kurallar backend'de; bu pencere önizler.
 */
export interface OffboardCandidate { id: string; name: string; roleLabel: string; priority: number }

interface PlanCategory {
    key: string; label: string; count: number;
    targetUserId: string | null; targetName: string | null;
    conflicts: number; warning: string | null;
}
interface Plan {
    user: { id: string; name: string; role: string; isActive: boolean };
    categories: PlanCategory[];
    totalOpen: number;
    errors: string[];
    canHardDelete: boolean;
}

export function OffboardUserModal({ user, candidates, onClose, onDone }: {
    user: { id: string; firstName: string; lastName: string };
    candidates: OffboardCandidate[];
    onClose: () => void;
    onDone: () => void;
}) {
    const { success, error: showError } = useToast();
    const [target, setTarget] = useState('');
    const [overrides, setOverrides] = useState<Record<string, string>>({});
    const [reason, setReason] = useState('');
    const [plan, setPlan] = useState<Plan | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const seq = useRef(0);

    const loadPlan = useCallback(async () => {
        const my = ++seq.current;
        try {
            const body: Record<string, unknown> = {};
            if (target) body.targetUserId = target;
            const ov = Object.fromEntries(Object.entries(overrides).filter(([, v]) => !!v));
            if (Object.keys(ov).length) body.overrides = ov;
            const res = await api.request<Plan>(`/admin/users/${user.id}/offboard-preview`, { method: 'POST', body });
            if (my === seq.current) { setPlan(res); setLoadError(null); }
        } catch (e) {
            if (my === seq.current) setLoadError(e instanceof ApiError ? e.message : 'İş yükü yüklenemedi.');
        }
    }, [user.id, target, overrides]);
    useEffect(() => { loadPlan(); }, [loadPlan]);

    const name = `${user.firstName} ${user.lastName}`.trim();
    const cats = plan?.categories ?? [];
    const missing = cats.some(c => !c.targetUserId);
    const conflicted = cats.some(c => c.conflicts > 0);
    const blocked = !plan || busy || (plan.errors.length > 0) || missing || conflicted;
    const others = candidates.filter(c => c.id !== user.id).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'tr'));

    const offboard = async () => {
        setBusy(true);
        try {
            const ov = Object.fromEntries(Object.entries(overrides).filter(([, v]) => !!v));
            const res = await api.request<{ transferred: { label: string; count: number }[] }>(`/admin/users/${user.id}/offboard`, {
                method: 'POST',
                body: { ...(target ? { targetUserId: target } : {}), ...(Object.keys(ov).length ? { overrides: ov } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) },
            });
            const moved = res.transferred.reduce((a, t) => a + t.count, 0);
            success('Kullanıcı pasifleştirildi', moved ? `${moved} açık iş devredildi; oturumları kapatıldı.` : 'Açık işi yoktu; oturumları kapatıldı.');
            onDone();
        } catch (e) {
            showError('İşlem yapılamadı', e instanceof ApiError ? e.message : 'Devir yapılamadı.');
            await loadPlan();
        } finally { setBusy(false); }
    };

    const hardDelete = async () => {
        setBusy(true);
        try {
            await api.request(`/admin/users/${user.id}`, { method: 'DELETE' });
            success('Silindi', 'Kullanıcı kalıcı olarak silindi.');
            onDone();
        } catch (e) {
            showError('Silinemedi', e instanceof ApiError ? e.message : 'Kullanıcı silinemedi.');
            setConfirmDelete(false);
        } finally { setBusy(false); }
    };

    return (
        <Modal open onClose={onClose} size="xl" title={`Kullanıcı ayrılışı: ${name}`}
            description="Açık işler seçtiğiniz kişiye devredilir, kullanıcı pasifleştirilir ve oturumları kapatılır. Kapalı işler ve geçmiş kayıtlar olduğu gibi kalır."
            footer={
                <div className="flex w-full flex-wrap items-center gap-2">
                    {plan?.canHardDelete && (confirmDelete
                        ? <>
                            <span className="text-xs text-red-700">Kalıcı silinsin mi? Geri alınamaz.</span>
                            <Button variant="danger" size="sm" onClick={hardDelete} loading={busy} data-testid="offboard-hard-delete-confirm">Evet, kalıcı sil</Button>
                            <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)} disabled={busy}>Vazgeç</Button>
                        </>
                        : <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(true)} disabled={busy} data-testid="offboard-hard-delete">Kalıcı sil</Button>)}
                    <div className="ml-auto flex gap-2">
                        <Button variant="secondary" onClick={onClose} disabled={busy}>İptal</Button>
                        <Button variant="primary" onClick={offboard} disabled={blocked} loading={busy} data-testid="offboard-submit">
                            {plan && plan.totalOpen === 0 ? 'Pasifleştir' : 'Devret ve Pasifleştir'}
                        </Button>
                    </div>
                </div>
            }>
            {loadError ? <p className="text-sm text-red-600">{loadError}</p>
                : !plan ? <p className="text-sm text-slate-500">İş yükü hesaplanıyor…</p>
                : (
                    <div className="space-y-4" data-testid="offboard-modal">
                        {plan.totalOpen === 0 ? (
                            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                                Bu kullanıcının üzerinde açık iş yok; devir gerekmez.
                            </p>
                        ) : (<>
                            <div>
                                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="offboard-target">Tüm işleri devralacak kişi</label>
                                <select id="offboard-target" value={target} onChange={e => setTarget(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                                    <option value="">Seçin…</option>
                                    {others.map(c => <option key={c.id} value={c.id}>{c.name} — {c.roleLabel}</option>)}
                                </select>
                                <p className="mt-1 text-xs text-slate-500">İsterseniz aşağıda kategori bazında farklı bir kişi seçebilirsiniz.</p>
                            </div>
                            <div className="overflow-hidden rounded-xl border border-slate-200">
                                <table className="w-full text-sm">
                                    <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                        <tr><th className="px-3 py-2">Açık iş</th><th className="px-3 py-2 w-16 text-right">Adet</th><th className="px-3 py-2">Devralan</th></tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {cats.map(c => (
                                            <tr key={c.key} data-testid={`offboard-cat-${c.key}`}>
                                                <td className="px-3 py-2 align-top">
                                                    <div className="text-slate-800">{c.label}</div>
                                                    {c.conflicts > 0 && <div className="mt-1 text-xs text-red-700">Görev ayrılığı: {c.targetName}, {c.conflicts} kayıtta zaten karşı kontrolcü. Başka bir kişi seçin.</div>}
                                                    {c.warning && <div className="mt-1 text-xs text-amber-700">{c.warning}</div>}
                                                </td>
                                                <td className="px-3 py-2 text-right align-top font-semibold">{c.count}</td>
                                                <td className="px-3 py-2 align-top">
                                                    <select aria-label={`${c.label} devralan`} value={overrides[c.key] ?? ''}
                                                        onChange={e => setOverrides(o => ({ ...o, [c.key]: e.target.value }))}
                                                        className={`w-full rounded-lg border px-2 py-1.5 text-sm ${c.conflicts > 0 || !c.targetUserId ? 'border-red-300' : 'border-slate-300'}`}>
                                                        <option value="">{target ? `Varsayılan (${others.find(o => o.id === target)?.name ?? ''})` : 'Seçin…'}</option>
                                                        {others.map(o => <option key={o.id} value={o.id}>{o.name} — {o.roleLabel}</option>)}
                                                    </select>
                                                </td>
                                            </tr>
                                        ))}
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
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <StatusBadge variant={plan.canHardDelete ? 'success' : 'neutral'}>{plan.canHardDelete ? 'Geçmiş kaydı yok' : 'Geçmiş kaydı var'}</StatusBadge>
                            {plan.canHardDelete
                                ? 'Hiç işlem geçmişi olmadığı için kalıcı da silinebilir.'
                                : 'İşlem/denetim geçmişi olduğu için kalıcı silinemez; pasif kullanıcı olarak saklanır (denetim izi korunur).'}
                        </div>
                    </div>
                )}
        </Modal>
    );
}
