'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import planningApi, { type AnnualOrganization, type AnnualOrganizationEdit } from '@/lib/planning-api';
import { Card } from './PlanningChrome';

const labels = { GMY: 'GMY', DIRECTORATE: 'Direktörlük', UNIT: 'Birim' } as const;
const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5';

export function AnnualOrganizationManagement({ year, data, locked, onSaved }: {
    year: number;
    data: AnnualOrganization;
    locked: boolean;
    onSaved: () => Promise<void>;
}) {
    const { error: showError, success } = useToast();
    const [edit, setEdit] = useState<AnnualOrganizationEdit>();
    const [saving, setSaving] = useState(false);
    const [catalog, setCatalog] = useState<AnnualOrganization>();
    useEffect(() => {
        let alive = true;
        if (!locked) void planningApi.yearOrganization(year, true)
            .then(value => { if (alive) setCatalog(value); })
            .catch(error => { if (alive) showError('Organizasyon kataloğu yüklenemedi', error.message); });
        return () => { alive = false; };
    }, [year, locked, showError]);
    const entries = [
        ...data.gmys.map(row => ({ ...row, kind: 'GMY' as const })),
        ...data.directorates.map(row => ({ ...row, kind: 'DIRECTORATE' as const, parentId: row.gmyId })),
        ...data.orgUnits.map(row => ({ ...row, kind: 'UNIT' as const, parentId: row.directorateId })),
    ];
    const known = new Set(entries.map(row => `${row.kind}:${row.id}`));
    const available = [
        ...(catalog?.gmys ?? []).map(row => ({ ...row, kind: 'GMY' as const })),
        ...(catalog?.directorates ?? []).map(row => ({ ...row, kind: 'DIRECTORATE' as const, parentId: row.gmyId })),
        ...(catalog?.orgUnits ?? []).map(row => ({ ...row, kind: 'UNIT' as const, parentId: row.directorateId })),
    ].filter(row => !known.has(`${row.kind}:${row.id}`));
    const options = [...entries, ...available];

    async function save() {
        if (!edit || saving || locked) return;
        setSaving(true);
        try {
            await planningApi.updateYearOrganization(year, edit);
            setEdit(undefined);
            await onSaved();
            success('Yılın organizasyon kapsamı güncellendi');
        } catch (error) {
            showError('Organizasyon güncellenemedi', error instanceof Error ? error.message : undefined);
        } finally { setSaving(false); }
    }

    return (
        <Card className="mb-4" title={`${year} organizasyon ayarları`}>
            {locked ? <p className="text-sm text-slate-600">Bu yılın organizasyon kapsamı düzenlemeye kapalı.</p> : (
                <div className="space-y-3 text-sm">
                    <label className="block max-w-lg">Düzenlenecek kayıt
                        <select className={selectClass} value={edit ? `${edit.kind}:${edit.id}` : ''} disabled={saving}
                            onChange={event => {
                                const entry = options.find(row => `${row.kind}:${row.id}` === event.target.value);
                                setEdit(entry ? { kind: entry.kind, id: entry.id, name: entry.name, isActive: entry.isActive,
                                    parentId: 'parentId' in entry ? entry.parentId : null,
                                    unitKind: 'unitKind' in entry ? entry.unitKind : undefined,
                                    parentUnitId: 'parentUnitId' in entry ? entry.parentUnitId : undefined } : undefined);
                            }}>
                            <option value="">Kayıt seçin</option>
                            {options.map(row => <option key={`${row.kind}:${row.id}`} value={`${row.kind}:${row.id}`}>{labels[row.kind]} · {row.name}{known.has(`${row.kind}:${row.id}`) ? '' : ' (katalog)'}</option>)}
                        </select>
                    </label>
                    {edit && <div className="flex flex-wrap items-end gap-3">
                        <label>Seçili yıldaki adı
                            <input className={selectClass} value={edit.name} maxLength={200} disabled={saving}
                                onChange={event => setEdit({ ...edit, name: event.target.value })} />
                        </label>
                        {edit.kind !== 'GMY' && <label>Bağlı olduğu {edit.kind === 'UNIT' ? 'direktörlük' : 'GMY'}
                            <select className={selectClass} value={edit.parentId ?? ''} disabled={saving}
                                onChange={event => setEdit({ ...edit, parentId: event.target.value || null, parentUnitId: null })}>
                                <option value="">Seçin</option>
                                {(edit.kind === 'UNIT' ? data.directorates : data.gmys).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                            </select>
                        </label>}
                        {edit.kind === 'UNIT' && <>
                            <label>Organizasyon türü
                                <select className={selectClass} value={edit.unitKind ?? 'UNIT'} disabled={saving}
                                    onChange={event => setEdit({ ...edit, unitKind: event.target.value as AnnualOrganizationEdit['unitKind'] })}>
                                    <option value="UNIT">Birim</option><option value="SERVICE">Servis</option><option value="TEAM">Ekip</option>
                                </select>
                            </label>
                            <label>Üst birim
                                <select className={selectClass} value={edit.parentUnitId ?? ''} disabled={saving}
                                    onChange={event => setEdit({ ...edit, parentUnitId: event.target.value || null })}>
                                    <option value="">Üst birim yok</option>
                                    {data.orgUnits.filter(row => row.id !== edit.id && row.directorateId === edit.parentId)
                                        .map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                                </select>
                            </label>
                        </>}
                        <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={edit.isActive} disabled={saving}
                            onChange={event => setEdit({ ...edit, isActive: event.target.checked })} /> Bu yıl aktif</label>
                        <Button onClick={save} loading={saving} disabled={!edit.name.trim() || (edit.kind === 'UNIT' && !edit.parentId)}>Kaydet</Button>
                    </div>}
                </div>
            )}
        </Card>
    );
}
