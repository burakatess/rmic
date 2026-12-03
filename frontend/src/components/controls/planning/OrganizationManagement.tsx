'use client';

import { useCallback, useEffect, useState } from 'react';
import api, { type DirectorateOption, type GmyOption } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { Card, SimpleTable } from './PlanningChrome';

type Edit = {
    kind: 'GMY' | 'Direktörlük';
    id?: string;
    name: string;
    code: string;
    gmyId: string;
    isActive: boolean;
};
const field = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export function OrganizationManagement({ onSaved }: { onSaved: () => Promise<void> }) {
    const { user } = useAuth();
    const role = user?.role?.name;
    const canManageGmy = role === 'SYSTEM_ADMIN';
    const canManageDirectorate = canManageGmy || role === 'RISK_CONTROL_MANAGER';
    const toast = useToast();
    const [gmys, setGmys] = useState<GmyOption[]>([]);
    const [directorates, setDirectorates] = useState<DirectorateOption[]>([]);
    const [edit, setEdit] = useState<Edit | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [gmys, directorates] = await Promise.all([api.getGmys(true), api.getDirectorates()]);
            setGmys(gmys);
            setDirectorates(directorates);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Organizasyon listesi yüklenemedi.');
        } finally { setLoading(false); }
    }, []);
    useEffect(() => { void load(); }, [load]);

    const openEdit = (kind: Edit['kind'], item?: GmyOption | DirectorateOption) => {
        setEdit({
            kind, id: item?.id, name: item?.name ?? '', code: item?.code ?? '',
            gmyId: item && 'gmyId' in item ? item.gmyId ?? '' : '',
            isActive: item?.isActive ?? true,
        });
    };

    const save = async () => {
        if (!edit || busy || !edit.name.trim()) return;
        setBusy(true);
        const { kind, id, isActive } = edit;
        const name = edit.name.trim();
        const code = edit.code.trim();
        try {
            if (kind === 'GMY') {
                if (id) await api.updateGmy(id, { name, code: code || null, isActive });
                else await api.createGmy({ name, code: code || undefined });
            } else {
                const gmyId = edit.gmyId || null;
                if (id) await api.updateDirectorate(id, { name, code: code || null, gmyId, isActive });
                else await api.createDirectorate({ name, code: code || undefined, gmyId });
            }
            toast.success(`${kind} kaydedildi`);
            setEdit(null);
            await Promise.all([load(), onSaved()]);
        } catch (err) {
            toast.error('Kayıt başarısız', err instanceof Error ? err.message : undefined);
        } finally { setBusy(false); }
    };

    return (
        <>
            <div className="mb-5 grid gap-4 xl:grid-cols-2">
                <Card title="Genel Müdür Yardımcılıkları" actions={canManageGmy && <Button size="sm" onClick={() => openEdit('GMY')}>GMY ekle</Button>}>
                    <SimpleTable maxHeight={260} head={['Ad', 'Kod', 'Durum', '']} rows={gmys.map(gmy => [
                        gmy.name, gmy.code ?? '—', gmy.isActive ? 'Aktif' : 'Pasif',
                        canManageGmy && <Button key={gmy.id} size="xs" variant="ghost" onClick={() => openEdit('GMY', gmy)}>Düzenle</Button>,
                    ])} />
                    {!loading && !error && !gmys.length && <p className="mt-2 text-sm text-slate-500">GMY kaydı bulunamadı.</p>}
                </Card>
                <Card title="Direktörlükler" actions={canManageDirectorate && <Button size="sm" onClick={() => openEdit('Direktörlük')}>Direktörlük ekle</Button>}>
                    <SimpleTable maxHeight={260} head={['Ad', 'Kod', 'Bağlı GMY', 'Durum', '']} rows={directorates.map(directorate => [
                        directorate.name, directorate.code ?? '—', directorate.gmyUnit?.name ?? directorate.gmy ?? '—', directorate.isActive ? 'Aktif' : 'Pasif',
                        canManageDirectorate && <Button key={directorate.id} size="xs" variant="ghost" onClick={() => openEdit('Direktörlük', directorate)}>Düzenle</Button>,
                    ])} />
                    {!loading && !error && !directorates.length && <p className="mt-2 text-sm text-slate-500">Direktörlük kaydı bulunamadı.</p>}
                </Card>
                {loading && <p role="status" className="text-sm text-slate-500">Organizasyon tanımları yükleniyor…</p>}
                {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" onClick={load} className="underline">Tekrar dene</button></p>}
            </div>
            {edit && (
                <Modal open title={edit.id ? `${edit.kind} düzenle` : `${edit.kind} ekle`} onClose={() => { if (!busy) setEdit(null); }}
                    footer={<div className="flex justify-end gap-2">
                        <Button variant="outline" disabled={busy} onClick={() => setEdit(null)}>Vazgeç</Button>
                        <Button loading={busy} disabled={!edit.name.trim()} onClick={save}>Kaydet</Button>
                    </div>}>
                    <div className="space-y-3 text-sm">
                        <label className="block">Ad<input className={field} value={edit.name} maxLength={200} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
                        <label className="block">Kod<input className={field} value={edit.code} maxLength={50} onChange={e => setEdit({ ...edit, code: e.target.value })} /></label>
                        {edit.kind === 'Direktörlük' && (
                            <label className="block">Bağlı GMY
                                <select className={field} value={edit.gmyId} onChange={e => setEdit({ ...edit, gmyId: e.target.value })}>
                                    <option value="">Bağlı GMY yok</option>
                                    {gmys.filter(gmy => gmy.isActive || gmy.id === edit.gmyId).map(gmy => <option key={gmy.id} value={gmy.id}>{gmy.name}</option>)}
                                </select>
                            </label>
                        )}
                        {edit.id && <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={e => setEdit({ ...edit, isActive: e.target.checked })} /> Aktif</label>}
                    </div>
                </Modal>
            )}
        </>
    );
}
