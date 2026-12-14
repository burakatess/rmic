'use client';

import type { AnnualPlanWorkspace } from '@/types/annual-plan';

type Status = AnnualPlanWorkspace['draftStatus'];
const STEPS: { key: string; label: string; match: Status[] }[] = [
    { key: 'draft', label: 'Takvim taslağı', match: ['OPEN', 'CHANGES_REQUESTED', 'IN_REVIEW'] },
    { key: 'pending', label: 'Onay bekliyor', match: ['PENDING_APPROVAL'] },
    { key: 'approved', label: 'Onaylandı — testler üretilebilir', match: ['APPROVED'] },
    { key: 'applied', label: 'Testler üretildi', match: ['APPLIED'] },
];

/**
 * Takvim üstündeki plan durumu şeridi (kullanıcı kararı 2026-12-04: onay test üretiminden önce,
 * ayrı sayfa değil). Akış: taslak → onaya gönder → yönetici onayı → testleri üret.
 */
export function CalendarWorkflowBar({ workspace, pendingCount, incomplete = 0, onSubmit, onApprove, onRequestChanges, busy }: {
    workspace: AnnualPlanWorkspace | null; pendingCount: number; incomplete?: number; busy: boolean;
    onSubmit: () => void; onApprove: () => void; onRequestChanges: () => void;
}) {
    if (!workspace) return null;
    const status = workspace.draftStatus;
    const active = STEPS.findIndex(step => step.match.includes(status));
    const reopened = status === 'APPLIED' && pendingCount > 0;
    const canSubmit = ['OPEN', 'CHANGES_REQUESTED', 'IN_REVIEW'].includes(status) || reopened;
    return (
        <section aria-label="Plan durumu" data-testid="calendar-workflow" data-status={status} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <ol className="flex flex-wrap items-center gap-1 text-xs">
                {STEPS.map((step, index) => (
                    <li key={step.key} aria-current={index === (reopened ? 0 : active) ? 'step' : undefined} className="flex items-center gap-1">
                        <span className={`rounded-full px-2.5 py-1 font-medium ${index === active && !reopened ? 'bg-blue-600 text-white' : index < active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                            {index + 1}. {step.label}
                        </span>
                        {index < STEPS.length - 1 && <span aria-hidden className="text-slate-300">›</span>}
                    </li>
                ))}
            </ol>
            <div className="flex-1 text-xs text-slate-600">
                {status === 'CHANGES_REQUESTED' && <span className="text-amber-700">Düzeltme istendi{workspace.decisionNote ? `: “${workspace.decisionNote}”` : ''}. </span>}
                {status === 'PENDING_APPROVAL' && workspace.pendingApproval && (
                    <span>{workspace.pendingApproval.submittedBy?.name ?? '—'} onaya gönderdi · onaylayabilecekler: {workspace.pendingApproval.approvers.map(a => a.name).join(', ') || '—'}. </span>
                )}
                {pendingCount > 0 && status === 'APPROVED' && <span>{pendingCount} kontrolün onaylı planı henüz teste dönüştürülmedi. </span>}
                {pendingCount > 0 && status !== 'PENDING_APPROVAL' && status !== 'APPROVED' && <span>{pendingCount} kontrolde onaylanmamış planlama değişikliği var. </span>}
                {canSubmit && incomplete > 0 && <span className="font-medium text-amber-700">{incomplete} kontrolde kontrolcü/ay eksik — tamamlanmadan onaya gönderilemez. </span>}
                {status === 'APPROVED' && <span>Onaylı plan: “Kontrol Testlerini Üret” ile operasyonel testleri oluşturun. Plan değişikliği için önce “Düzeltme iste”.</span>}
            </div>
            <div className="flex flex-wrap gap-2">
                {canSubmit && (
                    <button type="button" disabled={busy || pendingCount === 0} onClick={onSubmit} data-testid="calendar-submit"
                        className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white disabled:opacity-50" title={pendingCount === 0 ? 'Onaylanacak değişiklik yok' : undefined}>
                        Onaya gönder
                    </button>
                )}
                {workspace.capabilities?.canApprove && (
                    <button type="button" disabled={busy} onClick={onApprove} data-testid="calendar-approve" className="h-8 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-50">Planı onayla</button>
                )}
                {workspace.capabilities?.canRequestChanges && (
                    <button type="button" disabled={busy} onClick={onRequestChanges} className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 disabled:opacity-50">
                        {status === 'PENDING_APPROVAL' ? 'Düzeltme iste' : 'Düzeltme iste (düzenlemeye aç)'}
                    </button>
                )}
            </div>
        </section>
    );
}
