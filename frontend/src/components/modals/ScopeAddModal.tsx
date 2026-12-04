'use client';

import { useEffect, useRef, useState } from 'react';
import api from '@/lib/api';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { readPlanningYear } from '@/components/controls/planning/PlanningContext';

interface ScopeAddModalProps {
    open: boolean;
    onClose: () => void;
    controlIds: string[];
    initialYear?: number;
    onSuccess: (year: number) => void;
}

export default function ScopeAddModal({ open, onClose, controlIds, initialYear, onSuccess }: ScopeAddModalProps) {
    const { success, error } = useToast();
    const [year, setYear] = useState<number | ''>('');
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);

    useEffect(() => {
        if (open) setYear(initialYear ?? readPlanningYear(null));
    }, [open, initialYear]);

    const validYear = typeof year === 'number' && Number.isInteger(year) && year >= 2000 && year <= 2100;

    const save = async () => {
        if (!validYear || controlIds.length === 0 || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            const workspace = await api.getAnnualPlanWorkspace(year, { scope: 'ORG', pageSize: 1 });
            await api.saveAnnualPlanDraftItems(year, {
                expectedRevision: workspace.draftRevision,
                items: controlIds.map(controlId => ({ controlId, inScope: true })),
            }, { scope: workspace.scope.applied });
            success('Plan taslağı kaydedildi', `${year} yılı için takvimi ve kontrolcü atamalarını tamamlayın.`);
            onClose();
            onSuccess(year);
        } catch (err) {
            error('Plan taslağı kaydedilemedi', err instanceof Error ? err.message : undefined);
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <Modal open={open} onClose={() => { if (!saving) onClose(); }} title="Yıllık plan taslağına al" size="md"
            description={`${controlIds.length} kontrol seçildi. Test görevleri onaylı plan uygulandığında oluşturulur.`}
            footer={<div className="flex justify-end gap-2">
                <Button variant="outline" onClick={onClose} disabled={saving}>Vazgeç</Button>
                <Button onClick={save} loading={saving} disabled={!validYear || !controlIds.length}>Taslağa al ve takvimi aç</Button>
            </div>}>
            <label className="flex items-center gap-3 text-sm font-medium text-slate-700">
                Plan yılı
                <input type="number" min={2000} max={2100} value={year} disabled={saving}
                    onChange={e => setYear(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-28 rounded-lg border border-slate-300 px-3 py-2" />
            </label>
        </Modal>
    );
}
