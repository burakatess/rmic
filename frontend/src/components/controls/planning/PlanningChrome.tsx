'use client';

import Link from 'next/link';
import { PageHeader, StatusBadge, LoadingState, ErrorState, EmptyState } from '@/components/ui';
import { usePlanning } from './PlanningContext';

const STATUS_VARIANT: Record<string, 'neutral' | 'info' | 'warning' | 'success' | 'primary'> = {
    OPEN: 'neutral', IN_REVIEW: 'info', PENDING_APPROVAL: 'warning', CHANGES_REQUESTED: 'warning', APPROVED: 'success', APPLIED: 'success', ARCHIVED: 'neutral',
};

export function PlanningYearSelect({ compact = false }: { compact?: boolean }) {
    const { year, setYear, years } = usePlanning();
    const now = new Date().getFullYear();
    const options = [...new Set([...years.map((y) => y.year), now - 1, now, now + 1, year])].sort((a, b) => a - b);
    return (
        <label className={`flex items-center gap-2 text-sm text-slate-600 ${compact ? '' : 'bg-white border border-slate-200 rounded-lg px-3 py-1.5 shadow-sm'}`}>
            <span className="font-medium">Planlama yılı</span>
            <select aria-label="Planlama yılı" value={year} onChange={(e) => setYear(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500">
                {options.map((y) => {
                    const r = years.find((x) => x.year === y);
                    return <option key={y} value={y}>{y}{r ? ` — ${r.status === 'ARCHIVED' ? 'Arşiv' : r.planStatusLabel}` : ''}</option>;
                })}
            </select>
        </label>
    );
}

/** Planlama sayfası başlığı (yıl seçimi Kontrol Yönetimi üst menüsündeki ortak seçicidedir — spec 2): plan durumu, veri kaynağı (taslak/uygulanan/onaylı) ve uyarılar. */
export function PlanningHeader({ title, description, actions, showMode = true }: { title: string; description?: string; actions?: React.ReactNode; showMode?: boolean }) {
    const { data, mode, setMode, year } = usePlanning();
    const st = data?.yearInfo.yearStatus === 'ARCHIVED' ? 'ARCHIVED' : data?.yearInfo.planStatus ?? null;
    return (
        <>
            <PageHeader
                title={title}
                description={description}
                breadcrumbs={[{ label: 'Kontrol Yönetimi', href: '/controls' }, { label: 'Planlama', href: '/controls/planning' }, { label: title }]}
                badge={st ? <StatusBadge variant={STATUS_VARIANT[st] ?? 'neutral'}>{st === 'ARCHIVED' ? 'Arşivlendi' : data?.yearInfo.planStatusLabel}</StatusBadge> : <StatusBadge variant="neutral">{year} planı yok</StatusBadge>}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {showMode && (
                            <label className="flex items-center gap-2 text-sm text-slate-600">
                                <span>Veri</span>
                                <select aria-label="Veri kaynağı" value={mode} onChange={(e) => setMode(e.target.value as any)}
                                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    title="Etkin plan: taslak değişiklikleri dahil. Uygulanan: yalnız uygulanmış Dönem Kontrolleri. Onaylı: son onaylı revizyonun donmuş verisi.">
                                    <option value="plan">Etkin plan (taslak dahil)</option>
                                    <option value="actual">Uygulanan plan</option>
                                    <option value="approved">Son onaylı revizyon</option>
                                </select>
                            </label>
                        )}
                        {actions}
                    </div>
                }
            />
            {data && data.meta.inheritedParams && (
                <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                    {year} yılı için planlama parametre seti henüz tanımlı değil; hesaplar {data.meta.paramSourceYear ?? 'varsayılan'} {data.meta.paramSourceYear ? 'yılının' : ''} parametreleriyle yapılıyor.
                    Yılı <Link className="font-medium underline" href={`/controls/planning/parameters?year=${year}`}>Parametre Yönetimi</Link> ekranından oluşturunuz.
                </div>
            )}
            {data && mode === 'approved' && (
                <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
                    Gösterilen değerler {year} planının {data.meta.revisionNo}. onaylı revizyonunun donmuş verisidir; güncel parametre veya envanter değişikliklerinden etkilenmez.
                </div>
            )}
        </>
    );
}

/** Ortak yükleniyor / hata / boş durumları. */
export function PlanningGate({ children }: { children: React.ReactNode }) {
    const { data, loading, error, reload, year, mode } = usePlanning();
    if (loading && !data) return <LoadingState message={`${year} planlama verisi hesaplanıyor…`} />;
    if (error) return <ErrorState title={mode === 'approved' ? 'Onaylı revizyon bulunamadı' : 'Planlama verisi yüklenemedi'} description={error} onRetry={reload} />;
    if (!data) return null;
    if (!data.rows.length) return <EmptyState title="Kontrol envanteri boş" description="Planlama için önce Kontrol Envanteri'ne kontrol ekleyiniz veya Excel ile içe aktarınız." />;
    return <>{children}</>;
}

export function WarningsPanel({ max = 8 }: { max?: number }) {
    const { data } = usePlanning();
    if (!data?.warnings.length) return null;
    const tone = { Kritik: 'border-red-200 bg-red-50 text-red-800', Uyarı: 'border-amber-200 bg-amber-50 text-amber-800', Bilgi: 'border-blue-200 bg-blue-50 text-blue-800' } as const;
    return (
        <section aria-label="Planlama uyarıları" className="mb-5 space-y-2">
            {data.warnings.slice(0, max).map((w) => (
                <div key={w.code} className={`rounded-lg border px-4 py-2 text-sm ${tone[w.level]}`}><span className="font-semibold">{w.level}:</span> {w.msg}</div>
            ))}
        </section>
    );
}

export function Card({ title, children, actions, className = '' }: { title?: string; children: React.ReactNode; actions?: React.ReactNode; className?: string }) {
    return (
        <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
            {(title || actions) && (
                <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                    {title && <h2 className="text-sm font-semibold text-slate-800">{title}</h2>}
                    {actions}
                </header>
            )}
            <div className="p-4">{children}</div>
        </section>
    );
}

/** Basit, erişilebilir veri tablosu (planlama matrisleri için; büyük tablolar DataTable kullanır). */
export function SimpleTable({ head, rows, footer, dense = false, maxHeight }: { head: React.ReactNode[]; rows: React.ReactNode[][]; footer?: React.ReactNode[]; dense?: boolean; maxHeight?: number }) {
    const pad = dense ? 'px-2 py-1' : 'px-3 py-2';
    return (
        <div className="overflow-auto" style={maxHeight ? { maxHeight } : undefined}>
            <table className="min-w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr>{head.map((h, i) => <th key={i} scope="col" className={`${pad} border-b border-slate-200 text-left text-xs font-semibold text-slate-600 ${i > 0 ? 'text-right' : ''}`}>{h}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i} className="border-b border-slate-100 hover:bg-slate-50/60">
                            {r.map((c, j) => <td key={j} className={`${pad} ${j > 0 ? 'text-right tabular-nums' : ''} text-slate-700`}>{c}</td>)}
                        </tr>
                    ))}
                </tbody>
                {footer && (
                    <tfoot className="bg-slate-50 font-semibold">
                        <tr>{footer.map((c, j) => <td key={j} className={`${pad} ${j > 0 ? 'text-right tabular-nums' : ''} text-slate-800`}>{c}</td>)}</tr>
                    </tfoot>
                )}
            </table>
        </div>
    );
}
