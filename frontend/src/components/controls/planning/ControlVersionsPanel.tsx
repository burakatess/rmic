'use client';

import { useEffect, useState } from 'react';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui';
import planningApi from '@/lib/planning-api';

const KEY_LABEL: Record<string, string> = {
    name: 'Ad', description: 'Tanım', testSteps: 'Test adımları', mehaz: 'Mehaz', type: 'Tip', nature: 'Nitelik', frequency: 'Periyot',
    selectedMonths: 'Aylar', directorateId: 'Direktörlük', gmy: 'GMY', orgUnitId: 'Birim', areaCode: 'Kategori', subAreaCode: 'Alt kategori', kindCode: 'Tür', methodCode: 'Yöntem',
    priorityCode: 'Öncelik', technicalDepth: 'Teknik derinlik', prepHours: 'Hazırlık süresi', execHours: 'Uygulama süresi', evalHours: 'Değerlendirme süresi',
    secondReviewHours: '2. kontrolcü süresi', secondReviewRequired: '2. kontrolcü ihtiyacı',
    planningNote: 'Planlama notu', status: 'Durum',
};
// Geçerlilik başlangıcı/bitişi kaldırıldı (2026-12-05); eski sürüm snapshot'larında da gösterilmez.
const archivedFields = new Set(['automation', 'automationPotential', 'automationType', 'automationDetail', 'optimizationGroupId', 'validFrom', 'validTo']);
const SHOW = ['frequency', 'areaCode', 'kindCode', 'priorityCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours', 'status'];

/** Kontrol sürüm geçmişi: değişmez snapshot'lar ve her yılın hangi sürümle planlandığı. */
export function ControlVersionsPanel({ controlId, currentVersion }: { controlId: string; currentVersion?: number }) {
    const [data, setData] = useState<{ versions: any[]; scopes: { year: number; controlVersion: number | null; status: string }[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<number | null>(null);
    useEffect(() => { planningApi.controlVersions(controlId).then(setData).catch((e) => setError(e?.message || 'Sürümler yüklenemedi')); }, [controlId]);
    if (error) return <ErrorState compact description={error} />;
    if (!data) return <LoadingState compact />;
    if (!data.versions.length) return <EmptyState title="Sürüm kaydı yok" description="Bu kontrol için henüz sürüm kaydı oluşmamış." />;
    return (
        <div className="space-y-4">
            {data.scopes.length > 0 && (
                <div className="flex flex-wrap gap-2 text-xs">
                    {data.scopes.map((s) => (
                        <span key={s.year} className={`rounded-full border px-2.5 py-1 ${s.controlVersion != null && currentVersion != null && s.controlVersion < currentVersion ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                            {s.year}: sürüm {s.controlVersion ?? '—'}{s.status === 'REMOVED' ? ' (kapsam dışı)' : ''}{s.controlVersion != null && currentVersion != null && s.controlVersion < currentVersion ? ' — yeni sürüm uygulanmadı' : ''}
                        </span>
                    ))}
                </div>
            )}
            <ol className="space-y-2">
                {data.versions.map((v) => (
                    <li key={v.id} className="rounded-xl border border-slate-200 bg-white">
                        <button type="button" onClick={() => setOpen(open === v.version ? null : v.version)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm">
                            <span><b>Sürüm {v.version}</b> <span className="text-slate-500">· {new Date(v.createdAt).toLocaleString('tr-TR')} · {v.createdBy ?? 'Sistem'}</span></span>
                            <span className="text-xs text-slate-500">{v.changedKeys?.length ? v.changedKeys.filter((k: string) => !archivedFields.has(k)).map((k: string) => KEY_LABEL[k] ?? k).join(', ') : v.changeNote}</span>
                        </button>
                        {open === v.version && (
                            <div className="border-t border-slate-100 px-4 py-3 text-sm">
                                {v.changeNote && <p className="mb-2 text-slate-700"><b>Not:</b> {v.changeNote}</p>}
                                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 md:grid-cols-3">
                                    {SHOW.filter((k) => k in (v.snapshot ?? {})).map((k) => (
                                        <div key={k} className="flex justify-between gap-2 border-b border-slate-50 py-0.5"><dt className="text-slate-500">{KEY_LABEL[k]}</dt><dd className="font-medium text-slate-800">{fmt(v.snapshot[k])}</dd></div>
                                    ))}
                                </dl>
                                <details className="mt-2"><summary className="cursor-pointer text-xs text-blue-700">Tüm alanlar (JSON)</summary><pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(v.snapshot, (key, value) => archivedFields.has(key) ? undefined : value, 2)}</pre></details>
                            </div>
                        )}
                    </li>
                ))}
            </ol>
        </div>
    );
}

function fmt(v: unknown) {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleDateString('tr-TR');
    return String(v);
}
