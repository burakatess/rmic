'use client';

import { useEffect, useState } from 'react';
import api, { type DirectorateOption, type GmyOption } from '@/lib/api';

type OrganizationValue = { gmy: string; directorateId: string };
const field = 'mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20';

export function ControlOrganizationFields({ value, onChange }: {
    value: OrganizationValue;
    onChange: (value: OrganizationValue) => void;
}) {
    const [gmys, setGmys] = useState<GmyOption[]>([]);
    const [directorates, setDirectorates] = useState<DirectorateOption[]>([]);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        let active = true;
        Promise.all([api.getGmys(true), api.getDirectorates()]).then(([gmys, dirs]) => {
            if (active) { setGmys(gmys); setDirectorates(dirs); }
        }).catch(err => {
            if (active) setError(err instanceof Error ? err.message : 'Organizasyon listesi yüklenemedi.');
        });
        return () => { active = false; };
    }, []);

    const selectedDirectorate = directorates.find(dir => dir.id === value.directorateId);
    const selectedGmy = selectedDirectorate?.gmyUnit?.name ?? value.gmy;
    const gmyOptions = gmys.filter(gmy => gmy.isActive || gmy.name === selectedGmy);
    const directorateOptions = directorates.filter(dir => dir.id === value.directorateId ||
        (dir.isActive && dir.gmyUnit?.isActive !== false && (!selectedGmy || !dir.gmyId || dir.gmyUnit?.name === selectedGmy)));

    return (
        <>
            <label className="block text-xs font-bold text-slate-700">
                İlgili Genel Müdür Yardımcılığı
                <select value={selectedGmy} className={field} onChange={e => {
                    const gmy = e.target.value;
                    const directorateId = selectedDirectorate?.gmyUnit && selectedDirectorate.gmyUnit.name !== gmy
                        ? '' : value.directorateId;
                    onChange({ gmy, directorateId });
                }}>
                    <option value="">Genel Müdür Yardımcılığı seçin</option>
                    {selectedGmy && !gmyOptions.some(g => g.name === selectedGmy) && <option value={selectedGmy}>{selectedGmy} (mevcut)</option>}
                    {gmyOptions.map(g => <option key={g.id} value={g.name}>{g.name}{g.isActive ? '' : ' (pasif)'}</option>)}
                </select>
            </label>
            <label className="block text-xs font-bold text-slate-700">
                İlgili Direktörlük <span className="text-red-500">*</span>
                <select required value={value.directorateId} className={field} onChange={e => {
                    const directorateId = e.target.value;
                    const gmy = directorates.find(d => d.id === directorateId)?.gmyUnit?.name ?? selectedGmy;
                    onChange({ gmy, directorateId });
                }}>
                    <option value="">Direktörlük seçin</option>
                    {value.directorateId && !selectedDirectorate && <option value={value.directorateId}>Mevcut direktörlük</option>}
                    {directorateOptions.map(dir => <option key={dir.id} value={dir.id}>{dir.name}{dir.isActive ? '' : ' (pasif)'}</option>)}
                </select>
            </label>
            {error && <p role="alert" className="col-span-full text-sm text-red-700">{error}</p>}
        </>
    );
}
