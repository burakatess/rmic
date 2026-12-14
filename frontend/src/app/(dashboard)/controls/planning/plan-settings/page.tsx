'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import planningApi, { type YearTransfer, type YearTransferGroup, type YearTransferResult } from '@/lib/planning-api';

const GROUPS: [YearTransferGroup, string][] = [
    ['INVENTORY', 'Kontrol envanteri, tanımlar, periyotlar ve kontrolün organizasyon referansları'],
    ['ORGANIZATION', 'Yılın organizasyon hiyerarşisi ve kapsamı'],
    ['PARAMETERS', 'Planlama, kapasite ve iş yükü parametreleri'],
    ['TEAM', 'Ekip üyeleri ve kapasite profilleri'],
    ['RISKS', 'Kontrol-risk eşleştirmeleri'],
    ['REGULATIONS', 'Kontrol-mevzuat eşleştirmeleri'],
    ['CALENDAR', 'Uygulanan takvimin ay dağılımları'],
    ['ASSIGNMENTS', 'Uygulanan kontrolcü atamaları'],
];

export default function PlanSettingsPage() {
    const { year, years, reload, reloadYears } = usePlanning();
    const { error: toastError, success: toastSuccess } = useToast();
    const [sourceYear, setSourceYear] = useState<number>();
    const [groups, setGroups] = useState<YearTransferGroup[]>(['INVENTORY', 'RISKS', 'REGULATIONS']);
    const [preview, setPreview] = useState<{ request: YearTransfer; result: YearTransferResult }>();
    const [busy, setBusy] = useState(false);
    const [history, setHistory] = useState<Awaited<ReturnType<typeof planningApi.transferHistory>>>([]);

    useEffect(() => {
        let active = true;
        setHistory([]);
        setPreview(undefined);
        void planningApi.transferHistory(year).then(rows => { if (active) setHistory(rows); }).catch(error => {
            if (active) toastError('Aktarım geçmişi yüklenemedi', error.message);
        });
        return () => { active = false; };
    }, [year, toastError]);

    async function run(dryRun: boolean) {
        if (!sourceYear || busy) return;
        const request = { sourceYear, targetYear: year, groups, preview: dryRun };
        if (!dryRun && (!preview || JSON.stringify(preview.request) !== JSON.stringify({ ...request, preview: true }))) return;
        setBusy(true);
        try {
            const result = await planningApi.transferYear(request);
            if (dryRun) {
                setPreview({ request, result });
            } else {
                setPreview(undefined);
                setHistory(await planningApi.transferHistory(year));
                await Promise.all([reload(), reloadYears()]);
                toastSuccess('Aktarım tamamlandı', `${result.inventory} envanter kaydı ve ${result.draftRows} takvim taslağı eklendi.`);
            }
        } catch (error) {
            toastError('Aktarım yapılamadı', error instanceof Error ? error.message : undefined);
        } finally {
            setBusy(false);
        }
    }

    const target = years.find(row => row.year === year);
    const result = preview?.result;
    return (
        <>
            <PlanningHeader title="Plan Ayarları" showMode={false} actions={
                <Link href={`/controls/planning/parameters?year=${year}&tab=years`} className="text-sm font-semibold text-blue-700 hover:underline">
                    Planlama yıllarını yönet
                </Link>
            } />
            <div className="space-y-4">
                <Card title={`${year} yılına veri aktar`}>
                    <label className="mb-4 flex max-w-sm items-center gap-3 text-sm font-medium">
                        Kaynak yıl
                        <select className="rounded-md border border-slate-300 bg-white px-2 py-1" value={sourceYear ?? ''} disabled={busy}
                            onChange={event => { setSourceYear(Number(event.target.value) || undefined); setPreview(undefined); }}>
                            <option value="">Yıl seçin</option>
                            {years.filter(row => row.year !== year).map(row => <option key={row.year} value={row.year}>{row.year}</option>)}
                        </select>
                    </label>
                    <fieldset className="space-y-2" disabled={busy}>
                        <legend className="mb-2 text-sm font-semibold">Aktarılacak veriler</legend>
                        {GROUPS.map(([group, label]) => (
                            <label key={group} className="flex items-center gap-2 text-sm text-slate-700">
                                <input type="checkbox" checked={groups.includes(group)} onChange={event => {
                                    setGroups(values => event.target.checked ? [...values, group] : values.filter(value => value !== group));
                                    setPreview(undefined);
                                }} />
                                {label}
                            </label>
                        ))}
                    </fieldset>
                    <p className="mt-4 text-sm text-slate-600">Hedefteki mevcut envanter ve taslak kayıtları korunur. Organizasyon seçilirse hedef yılın hiyerarşisi kaynak yıldan alınır.</p>
                    {(!target?.defined || target.locked) && <p className="mt-2 text-sm text-amber-800">Aktarım için hedef yılın tanımlı ve düzenlemeye açık olması gerekir.</p>}
                    <div className="mt-4 flex gap-2">
                        <Button variant="outline" onClick={() => run(true)} disabled={!sourceYear || !groups.length || !target?.defined || target.locked || busy}>Önizle</Button>
                        <Button onClick={() => run(false)} disabled={!preview || busy}>Aktar</Button>
                    </div>
                    {result && (
                        <div className="mt-4 rounded-md bg-slate-50 p-3 text-sm text-slate-700" role="status">
                            {result.inventory} yeni envanter, {result.existingInventory} mevcut envanter, {result.parameters} parametre,
                            {' '}{result.team} ekip üyesi, {result.draftRows} takvim taslağı, {result.organization} organizasyon kaydı ve {result.mappings} eşleştirme güncellemesi
                        </div>
                    )}
                </Card>
                <Card title="Aktarım geçmişi">
                    {history.length ? <SimpleTable head={['Tarih', 'Kaynak yıl', 'Envanter', 'Parametre', 'Ekip', 'Takvim', 'Organizasyon', 'Eşleştirme']}
                        rows={history.map(row => [new Date(row.createdAt).toLocaleString('tr-TR'), row.newValue.sourceYear,
                            row.newValue.inventory, row.newValue.parameters, row.newValue.team, row.newValue.draftRows, row.newValue.organization ?? 0, row.newValue.mappings ?? 0])} />
                        : <p className="text-sm text-slate-600">Bu yıl için aktarım kaydı yok.</p>}
                </Card>
            </div>
        </>
    );
}
