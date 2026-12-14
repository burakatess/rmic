'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import type { AnnualPlanAssignmentDecision, AnnualPlanPreview } from '@/types/annual-plan';
import type { PlanRow } from '@/types/planning';

/**
 * Spec 7.1 — test üretimi öncesi özet ve üretim. Tümü (controlIds yok) ya da yalnız seçili kontroller (spec 9.3).
 * Üretim mevcut onaylı-plan uygulamasıyla yapılır; aynı dönem için ikinci test oluşmaz (planlama dönemi ↔ test birebir).
 */
export function GenerateTestsModal({ year, revision, controlIds, rows, onClose, onDone, submitting = false }: {
    year: number; revision: number; controlIds?: string[]; rows: Map<string, PlanRow>; onClose: () => void; onDone: () => void;
    submitting?: boolean;
}) {
    const toast = useToast();
    const [preview, setPreview] = useState<AnnualPlanPreview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [decisions, setDecisions] = useState<Record<string, AnnualPlanAssignmentDecision>>({});
    const [running, setRunning] = useState(false);
    const [note, setNote] = useState('');

    const load = async () => {
        setError(null);
        try {
            const result = await api.previewAnnualPlanApply(year, controlIds);
            setPreview(result);
            setDecisions(Object.fromEntries((result.savedAssignmentDecisions ?? []).map(d => [d.taskId, d])));
        } catch (err) { setError(err instanceof Error ? err.message : 'Önizleme alınamadı'); }
    };
    useEffect(() => { void load(); }, [year, controlIds?.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

    const affected = preview ? [...preview.toAdd, ...preview.toModify].map(item => item.controlId) : [];
    const alreadyGenerated = affected.reduce((sum, id) => sum + (rows.get(id)?.tests?.generated ?? 0), 0);
    const assignmentTasks = preview?.conflicts.filter(c => c.type === 'ASSIGNMENT').flatMap(c => c.ongoingTasks.map(t => ({ ...t, controlId: c.controlId, controlCode: c.controlCode }))) ?? [];
    const otherConflicts = preview?.conflicts.filter(c => c.type !== 'ASSIGNMENT') ?? [];
    const undecided = assignmentTasks.filter(task => !decisions[task.id]).length;
    const blocked = !preview || !!preview.missingSchedule.length || !!preview.assignmentBlocked.length || otherConflicts.length > 0 || undecided > 0
        || affected.length + (preview?.toRemove.length ?? 0) === 0;

    const run = async () => {
        if (!preview || blocked) return;
        setRunning(true);
        try {
            if (submitting) {
                await api.submitAnnualPlan(year, revision, note.trim() || undefined, Object.values(decisions));
                toast.success('Plan onaya gönderildi');
                onDone();
                return;
            }
            const result = await api.applyAnnualPlan(year, revision, Object.values(decisions), controlIds);
            if (!result.applied) {
                toast.error('Testler üretilemedi', 'Önizleme değişti; güncel özeti kontrol edin.');
                await load();
                return;
            }
            toast.success('Kontrol testleri üretildi', `${result.tasksCreated ?? 0} test oluşturuldu.`);
            onDone();
        } catch (err) {
            toast.error(submitting ? 'Plan onaya gönderilemedi' : 'Testler üretilemedi', err instanceof Error ? err.message : undefined);
        } finally { setRunning(false); }
    };

    const stat = (label: string, value: number, tone = 'text-slate-900') => (
        <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"><div className="text-[11px] text-slate-500">{label}</div><div className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</div></div>
    );
    const list = (title: string, items: { controlId: string; controlCode: string; name: string }[], tone: string) => items.length > 0 && (
        <div className={`rounded-lg border px-3 py-2 text-xs ${tone}`}>
            <div className="mb-1 font-semibold">{title} ({items.length})</div>
            <ul className="max-h-28 space-y-0.5 overflow-auto">{items.map(item => <li key={item.controlId}><b>{item.controlCode}</b> {item.name}</li>)}</ul>
        </div>
    );

    return (
        <Modal open onClose={() => { if (!running) onClose(); }} size="lg"
            title={submitting ? 'Planı onaya gönder' : controlIds?.length === 1 ? 'Seçili kontrolün testlerini üret' : controlIds?.length ? `Seçili kontrollerin testlerini üret (${controlIds.length})` : 'Kontrol testlerini üret'}
            description={submitting ? `${year} planındaki değişiklikleri ve üretilecek testleri gözden geçirin.` : `${year} onaylı planına göre operasyonel kontrol testleri oluşturulur. Daha önce üretilmiş testler yeniden oluşturulmaz.`}
            footer={<div className="flex justify-end gap-2">
                <Button variant="outline" onClick={onClose} disabled={running}>Vazgeç</Button>
                <Button onClick={run} loading={running} disabled={blocked} data-testid={submitting ? 'submit-plan-confirm' : 'generate-tests-confirm'}>{submitting ? 'Onaya gönder' : 'Testleri üret'}</Button>
            </div>}>
            {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {!preview && !error && <p className="text-sm text-slate-500">Özet hazırlanıyor…</p>}
            {preview && (
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {stat('Planlanan kontrol', affected.length)}
                        {stat('Oluşturulacak kontrol testi', preview.taskSummary.toCreate, 'text-blue-700')}
                        {stat('Daha önce oluşturulmuş test', alreadyGenerated)}
                        {stat('Eksik kontrolcü ataması', preview.assignmentBlocked.length, preview.assignmentBlocked.length ? 'text-red-700' : undefined)}
                        {stat('Geçersiz / eksik takvim', preview.missingSchedule.length, preview.missingSchedule.length ? 'text-red-700' : undefined)}
                        {stat('İptal edilecek bekleyen test', preview.taskSummary.toCancel, preview.taskSummary.toCancel ? 'text-amber-700' : undefined)}
                        {!!preview.taskSummary.moved && stat('Yeni aya taşınacak test (kodu korunur)', preview.taskSummary.moved, 'text-violet-700')}
                    </div>
                    {preview.taskSummary.protectedCount > 0 && <p className="text-xs text-slate-600">Başlamış veya tamamlanmış {preview.taskSummary.protectedCount} test korunur; sonuçları ve onay geçmişi değişmez.</p>}
                    {list('Kontrolcü ataması eksik — testleri üretilmez', preview.assignmentBlocked, 'border-red-200 bg-red-50 text-red-800')}
                    {list('Takvimi eksik — testleri üretilmez', preview.missingSchedule, 'border-red-200 bg-red-50 text-red-800')}
                    {list('Bu yıl kalan dönemi olmadığı için test oluşmayacak', preview.noUpcomingTasks ?? [], 'border-amber-200 bg-amber-50 text-amber-800')}
                    {otherConflicts.map(conflict => (
                        <p key={conflict.controlId} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"><b>{conflict.controlCode}</b>: {conflict.reason}</p>
                    ))}
                    {assignmentTasks.length > 0 && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                            <div className="mb-1 font-semibold">Kontrolcü değişikliği — devam eden testler için karar verin</div>
                            {assignmentTasks.map(task => (
                                <div key={task.id} className="flex flex-wrap items-center gap-3 py-0.5">
                                    <span className="w-48"><b>{task.testNo}</b> · {task.status}</span>
                                    {(['KEEP', 'REASSIGN'] as const).map(action => (
                                        <label key={action} className="flex items-center gap-1">
                                            <input type="radio" name={task.id} checked={decisions[task.id]?.action === action}
                                                onChange={() => setDecisions(current => ({ ...current, [task.id]: { controlId: task.controlId, taskId: task.id, action } }))} />
                                            {action === 'KEEP' ? `Mevcut kontrolcüde kalsın (${task.assigneeName ?? '—'})` : 'Yeni kontrolcüye devret'}
                                        </label>
                                    ))}
                                </div>
                            ))}
                        </div>
                    )}
                    {submitting ? <label className="block text-sm">Onay notu (isteğe bağlı)
                        <textarea className="mt-1 block w-full rounded border border-slate-300 p-2" maxLength={2000} value={note} onChange={event => setNote(event.target.value)} />
                    </label> : !blocked && <p className="text-xs text-emerald-700">Test kodları kontrol ve yıl bazında kronolojik sırayla verilir (ör. {year}-BTK-0001-T1).</p>}
                </div>
            )}
        </Modal>
    );
}
