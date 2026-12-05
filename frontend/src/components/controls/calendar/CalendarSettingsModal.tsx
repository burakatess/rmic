'use client';

import { useState, type FormEvent } from 'react';
import { Button, Modal } from '@/components/ui';
import { FREQUENCY_LABELS } from '@/lib/control-labels';
import { MONTH_LABELS_TR, REFERENCE_MONTH_INTERVAL } from '@/lib/month-group';
import planningApi from '@/lib/planning-api';
import type { PlanRow } from '@/types/planning';
import { monthsPayload, type CalendarSettings, type RowChange } from './calendar-model';

const DURATIONS = [
    ['prepHours', 'Hazırlık', 'hz'],
    ['execHours', 'Uygulama', 'uyg'],
    ['evalHours', 'Değerlendirme', 'deg'],
    ['secondReviewHours', 'İkinci kontrol', 'ik'],
] as const;
const INPUT = 'mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

function defaultMonths(frequency: string) {
    const interval = REFERENCE_MONTH_INTERVAL[frequency];
    return frequency === 'AD_HOC' ? [12] : interval ? Array.from({ length: 12 / interval }, (_, i) => (i + 1) * interval) : [];
}

export function CalendarSettingsModal({ row, year, change, onApply, onClose }: {
    row: PlanRow;
    year: number;
    change?: RowChange;
    onApply: (change: RowChange) => void;
    onClose: () => void;
}) {
    const [frequency, setFrequency] = useState(row.frequency);
    const [months, setMonths] = useState(row.months.length ? row.months : defaultMonths(row.frequency));
    const [hours, setHours] = useState<Record<string, string>>(() => Object.fromEntries(DURATIONS.map(([key]) => {
        const value = change?.settings?.[key] ?? row.yearOverrides?.[key];
        return [key, typeof value === 'number' ? String(value) : ''];
    })));
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const interval = frequency === 'AD_HOC' ? 12 : REFERENCE_MONTH_INTERVAL[frequency];

    async function apply(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError('');
        const settings: CalendarSettings = { ...change?.settings };
        if (!row.inScope || change?.months || frequency !== row.frequency || (interval && months.join() !== row.months.join())) {
            Object.assign(settings, { frequency, ...monthsPayload(frequency, months) });
        }
        for (const [key] of DURATIONS) {
            if (hours[key] !== '' && Number(hours[key]) !== (change?.settings?.[key] ?? row.yearOverrides?.[key])) {
                settings[key] = Number(hours[key]);
            }
        }
        if (row.inScope && Object.keys(settings).length === 0) { onClose(); return; }
        setBusy(true);
        try {
            const preview = await planningApi.calendarPreview(year, { ...settings, controlId: row.controlId, inScope: true });
            onApply({ settings, preview, months: undefined });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Planlama önizlemesi alınamadı.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <Modal open onClose={() => { if (!busy) onClose(); }} title={`${row.code} · Planlama bilgileri`}
            description={row.name} size="lg"
            footer={<div className="flex justify-end gap-2">
                <Button variant="outline" onClick={onClose} disabled={busy}>Vazgeç</Button>
                <Button type="submit" form="calendar-settings" loading={busy}>{row.inScope ? 'Taslağa al' : 'Plana al'}</Button>
            </div>}>
            <form id="calendar-settings" onSubmit={apply} className="space-y-4 text-sm">
                {/* Geçerlilik başlangıcı/bitişi kaldırıldı (kullanıcı kararı 2026-12-05). */}
                <div className="grid gap-3 sm:grid-cols-3">
                    <label>Kontrol periyodu
                        <select className={INPUT} value={frequency} onChange={event => { setFrequency(event.target.value); setMonths(defaultMonths(event.target.value)); }}>
                            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                </div>
                {interval && <fieldset>
                    <legend className="font-medium">Uygulama ayları</legend>
                    <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {Array.from({ length: 12 / interval }, (_, index) => {
                            const options = MONTH_LABELS_TR.slice(index * interval, (index + 1) * interval);
                            return <label key={index}>{frequency === 'AD_HOC' || frequency === 'ANNUAL' ? 'Ay' : `${index + 1}. dönem`}
                                <select className={INPUT} value={months[index] ?? ''} required
                                    onChange={event => setMonths(current => current.map((month, i) => i === index ? Number(event.target.value) : month))}>
                                    {options.map((month, offset) => <option key={month} value={index * interval + offset + 1}>{month}</option>)}
                                </select>
                            </label>;
                        })}
                    </div>
                </fieldset>}
                <fieldset>
                    <legend className="font-medium">Bir uygulama için tahmini süre (saat)</legend>
                    <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {DURATIONS.map(([key, label, unit]) => <label key={key}>{label}
                            <input className={INPUT} type="number" min="0" max="500" step="any" value={hours[key]}
                                placeholder={String(row.unit[unit])}
                                onChange={event => setHours(current => ({ ...current, [key]: event.target.value }))} />
                        </label>)}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">Yeni değer girmediğiniz alanlarda mevcut süre kullanılır.</p>
                </fieldset>
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            </form>
        </Modal>
    );
}
