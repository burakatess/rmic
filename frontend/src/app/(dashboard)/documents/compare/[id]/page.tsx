'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { PageShell, PageHeader, Button, StatusBadge, Input, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { PermissionGate, useAuth } from '@/components/auth';
import {
    comparisonsApi, saveBlob, REPORT_FORMAT_LABEL, AI_CATEGORY_LABEL, AI_SEVERITY_LABEL, AI_SEVERITY_VARIANT, PII_LABEL, CHANGE_KIND_LABEL, CHANGE_KIND_VARIANT, CLASS_VARIANT, COMPARE_STATUS_VARIANT, REVIEW_LABEL, SIGNAL_DETAIL_KEY, SIGNAL_LABEL, personName,
    type AiSeverity, type AiStatus, type ReportFormat, type ReportHistoryEntry, type ChangeKind, type ChangeReview, type ChangeSignal, type ComparisonChange, type ComparisonDetail, type DiffOp,
} from '@/lib/documents-api';

const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const KIND_DOT: Record<ChangeKind, string> = {
    UNCHANGED: 'bg-slate-300', ADDED: 'bg-emerald-500', REMOVED: 'bg-red-500', MODIFIED: 'bg-amber-500', MOVED: 'bg-blue-500',
};

export default function ComparisonResultPage() {
    return (
        <PermissionGate permission="document:compare" fallback={
            <PageShell><div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Doküman karşılaştırma yetkiniz yok (document:compare).</div></PageShell>
        }>
            <ComparisonResult />
        </PermissionGate>
    );
}

type View = 'side' | 'unified';

function ComparisonResult() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const { error: showError, success } = useToast();
    const [data, setData] = useState<ComparisonDetail | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [view, setView] = useState<View>('side');
    const [showUnchanged, setShowUnchanged] = useState(false);
    const [kindFilter, setKindFilter] = useState<ChangeKind | ''>('');
    const [signalFilter, setSignalFilter] = useState<ChangeSignal | ''>('');
    const [reviewFilter, setReviewFilter] = useState<ChangeReview | ''>('');
    const [aiFilter, setAiFilter] = useState<AiSeverity | ''>('');
    const [ai, setAi] = useState<AiStatus | null>(null);

    const load = useCallback(async () => {
        try { setData(await comparisonsApi.get(id)); setLoadError(null); } catch (e) { setLoadError(e instanceof Error ? e.message : 'Karşılaştırma yüklenemedi'); return; }
        try { setAi(await comparisonsApi.aiStatus(id)); } catch { setAi(null); }
    }, [id]);
    useEffect(() => { load(); }, [load]);
    const aiRunning = ai?.latestRun?.status === 'QUEUED' || ai?.latestRun?.status === 'RUNNING';
    const running = data?.status === 'QUEUED' || data?.status === 'RUNNING' || aiRunning;
    useEffect(() => {
        if (!running) return;
        const t = setInterval(load, 3000);
        return () => clearInterval(t);
    }, [running, load]);

    const visible = useMemo(() => (data?.changes ?? []).filter(c =>
        (showUnchanged || c.kind !== 'UNCHANGED' || kindFilter === 'UNCHANGED')
        && (!kindFilter || c.kind === kindFilter)
        && (!signalFilter || c.signals.includes(signalFilter))
        && (!reviewFilter || c.review === reviewFilter)
        && (!aiFilter || c.aiSeverity === aiFilter)), [data, showUnchanged, kindFilter, signalFilter, reviewFilter, aiFilter]);
    const aiCounts = useMemo(() => {
        const n: Partial<Record<AiSeverity, number>> = {};
        for (const c of data?.changes ?? []) if (c.aiSeverity) n[c.aiSeverity] = (n[c.aiSeverity] ?? 0) + 1;
        return n;
    }, [data]);

    const patchChange = (changeId: string, patch: Partial<ComparisonChange>) =>
        setData(d => d && ({ ...d, changes: d.changes.map(c => (c.id === changeId ? { ...c, ...patch } : c)) }));

    const remove = async () => {
        if (!data || !window.confirm(`${data.code} karşılaştırması listenizden kaldırılsın mı?`)) return;
        try { await comparisonsApi.remove(data.id); success('Kaldırıldı', data.code); router.push('/documents/compare'); } catch (e) { showError('Kaldırılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata'); }
    };

    if (loadError) {
        return <PageShell><div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">{loadError} <Link href="/documents/compare" className="ml-2 underline">Karşılaştırmalara dön</Link></div></PageShell>;
    }
    if (!data) return <PageShell><div className="p-6 text-sm text-slate-500">Yükleniyor…</div></PageShell>;

    const s = data.summary;
    const sideLink = (v: ComparisonDetail['sourceVersion'], label: string) =>
        v ? <Link href={`/documents/${v.documentId}`} className="text-blue-700 hover:underline">{label}</Link> : <span>{label}</span>;

    return (
        <PageShell>
            <PageHeader
                title={`Karşılaştırma ${data.code}`}
                breadcrumbs={[{ label: 'Doküman Yönetimi', href: '/documents' }, { label: 'Karşılaştırma', href: '/documents/compare' }, { label: data.code }]}
                badge={<StatusBadge variant={COMPARE_STATUS_VARIANT[data.status]} size="sm">{data.statusLabel}</StatusBadge>}
                actions={<Button variant="outline" size="sm" onClick={remove}>Listeden kaldır</Button>}
            />

            <div className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm md:grid-cols-2">
                <div><div className="text-xs font-semibold uppercase text-slate-500">Kaynak (eski)</div><div className="mt-0.5 text-slate-800">{sideLink(data.sourceVersion, data.sourceLabel)}</div></div>
                <div><div className="text-xs font-semibold uppercase text-slate-500">Hedef (yeni)</div><div className="mt-0.5 text-slate-800">{sideLink(data.targetVersion, data.targetLabel)}</div></div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 md:col-span-2">
                    <StatusBadge variant={CLASS_VARIANT[data.classification]} size="sm">{data.classificationLabel}</StatusBadge>
                    <span>Yöntem: {data.mode === 'HYBRID' ? 'hibrit (kural tabanlı + yapay zekâ önerisi)' : 'kural tabanlı (yapay zekâ kullanılmadı)'}</span>
                    <span>· Oluşturma {fmtDateTime(data.createdAt)}</span>
                    {data.finishedAt && <span>· Bitiş {fmtDateTime(data.finishedAt)}</span>}
                </div>
            </div>

            {(data.status === 'QUEUED' || data.status === 'RUNNING') && <div role="status" className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">Karşılaştırma {data.status === 'QUEUED' ? 'sırada' : 'çalışıyor'}. Geçici dosya varsa önce virüs taraması ve metin çıkarma tamamlanır; sayfa kendiliğinden yenilenir.</div>}
            {data.status === 'FAILED' && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><strong>Karşılaştırma tamamlanamadı.</strong> {data.error}</div>}
            {data.contentPurgedAt && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Geçici dosyanın saklama süresi doldu ({fmtDateTime(data.contentPurgedAt)}): dosya ve bölüm metinleri silindi. Özet sayılar korunuyor; ayrıntı için dosyayı yeniden yükleyip karşılaştırın.</div>}

            {s && (
                <>
                    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                        <SummaryCard label="Benzerlik" value={`%${Math.round(s.similarity * 100)}`} />
                        <SummaryCard label="Değişti" value={s.modified} tone="text-amber-700" onClick={() => setKindFilter(k => (k === 'MODIFIED' ? '' : 'MODIFIED'))} active={kindFilter === 'MODIFIED'} />
                        <SummaryCard label="Eklendi" value={s.added} tone="text-emerald-700" onClick={() => setKindFilter(k => (k === 'ADDED' ? '' : 'ADDED'))} active={kindFilter === 'ADDED'} />
                        <SummaryCard label="Silindi" value={s.removed} tone="text-red-700" onClick={() => setKindFilter(k => (k === 'REMOVED' ? '' : 'REMOVED'))} active={kindFilter === 'REMOVED'} />
                        <SummaryCard label="Yeri değişti" value={s.moved} tone="text-blue-700" onClick={() => setKindFilter(k => (k === 'MOVED' ? '' : 'MOVED'))} active={kindFilter === 'MOVED'} />
                        <SummaryCard label="Değişmedi" value={s.unchanged} onClick={() => setKindFilter(k => (k === 'UNCHANGED' ? '' : 'UNCHANGED'))} active={kindFilter === 'UNCHANGED'} />
                    </div>
                    <p className="mb-3 text-xs text-slate-500">
                        Kaynakta {s.sourceSections}, hedefte {s.targetSections} bölüm. İşaretler (süre, tarih, oran, yükümlülük ifadesi, numaralandırma) kural tabanlıdır;
                        hukuki yorum değildir ve doğrulanmalıdır.
                    </p>
                </>
            )}

            {data.status === 'DONE' && ai && <AiPanel comparisonId={data.id} status={ai} onStarted={load} />}

            {data.status === 'DONE' && <ReportPanel comparisonId={data.id} code={data.code} aiRunning={aiRunning} />}

            {data.status === 'DONE' && !data.contentPurgedAt && (
                <>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <div role="tablist" aria-label="Görünüm" className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                            {(['side', 'unified'] as View[]).map(v => (
                                <button key={v} role="tab" type="button" aria-selected={view === v} onClick={() => setView(v)}
                                    className={`rounded-md px-2.5 py-1 font-medium ${view === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                                    {v === 'side' ? 'Yan yana' : 'Birleşik'}
                                </button>
                            ))}
                        </div>
                        {(Object.keys(SIGNAL_LABEL) as ChangeSignal[]).filter(k => s?.signals?.[k]).map(k => (
                            <button key={k} type="button" aria-pressed={signalFilter === k} onClick={() => setSignalFilter(f => (f === k ? '' : k))}
                                className={`rounded-full border px-2.5 py-1 text-xs ${signalFilter === k ? 'border-violet-400 bg-violet-50 text-violet-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                                {SIGNAL_LABEL[k]} ({s?.signals?.[k]})
                            </button>
                        ))}
                        {(['HIGH', 'MEDIUM', 'LOW'] as AiSeverity[]).filter(k => aiCounts[k]).map(k => (
                            <button key={k} type="button" aria-pressed={aiFilter === k} onClick={() => setAiFilter(f => (f === k ? '' : k))}
                                className={`rounded-full border px-2.5 py-1 text-xs ${aiFilter === k ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                                AI: {AI_SEVERITY_LABEL[k]} ({aiCounts[k]})
                            </button>
                        ))}
                        <select aria-label="Değerlendirme filtresi" value={reviewFilter} onChange={e => setReviewFilter(e.target.value as ChangeReview | '')}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
                            <option value="">Tüm değerlendirmeler</option>
                            {(Object.keys(REVIEW_LABEL) as ChangeReview[]).map(r => <option key={r} value={r}>{REVIEW_LABEL[r]}</option>)}
                        </select>
                        <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-600">
                            <input type="checkbox" checked={showUnchanged} onChange={e => setShowUnchanged(e.target.checked)} /> Değişmeyen bölümleri göster
                        </label>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
                        <nav aria-label="Bölüm ağacı" className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-white p-2 lg:sticky lg:top-4">
                            {visible.length === 0 && <p className="px-2 py-1 text-xs text-slate-400">Filtreye uyan bölüm yok</p>}
                            <ul className="space-y-0.5">
                                {visible.map(c => (
                                    <li key={c.id}>
                                        <a href={`#chg-${c.seq}`} className="flex items-center gap-2 rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-slate-50">
                                            <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_DOT[c.kind]}`} aria-hidden="true" />
                                            <span className="truncate">{c.targetPath ?? c.sourcePath ?? `Bölüm ${c.seq + 1}`}</span>
                                            {c.review !== 'OPEN' && <span className="ml-auto text-[10px] text-slate-400">{REVIEW_LABEL[c.review]}</span>}
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </nav>
                        <div className="space-y-3">
                            {visible.map(c => <ChangeCard key={c.id} comparisonId={data.id} change={c} view={view} onPatched={patchChange} />)}
                        </div>
                    </div>
                </>
            )}
        </PageShell>
    );
}

function SummaryCard({ label, value, tone = 'text-slate-900', onClick, active }: { label: string; value: number | string; tone?: string; onClick?: () => void; active?: boolean }) {
    const cls = `rounded-xl border bg-white px-3 py-2 text-left ${active ? 'border-blue-400 ring-2 ring-blue-100' : 'border-slate-200'} ${onClick ? 'hover:bg-slate-50' : ''}`;
    const body = <><div className="text-xs text-slate-500">{label}</div><div className={`text-lg font-semibold ${tone}`}>{value}</div></>;
    return onClick ? <button type="button" aria-pressed={active} className={cls} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
}

/** Kelime farkı React span'leriyle çizilir (HTML enjeksiyonu yok). */
function Ops({ ops, show }: { ops: DiffOp[]; show: 'source' | 'target' | 'both' }) {
    return (
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
            {ops.map((o, i) => {
                if (o.op === 'eq') return <span key={i}>{o.text}</span>;
                if (o.op === 'del') return show === 'target' ? null : <del key={i} className="rounded bg-red-100 px-0.5 text-red-800 decoration-red-400">{o.text}</del>;
                return show === 'source' ? null : <ins key={i} className="rounded bg-emerald-100 px-0.5 text-emerald-900 no-underline">{o.text}</ins>;
            })}
        </p>
    );
}

function Plain({ text, tone }: { text: string | null; tone?: 'add' | 'del' | 'muted' }) {
    if (!text) return <p className="text-sm italic text-slate-400">—</p>;
    const cls = tone === 'add' ? 'bg-emerald-50 text-emerald-900' : tone === 'del' ? 'bg-red-50 text-red-900 line-through decoration-red-300' : 'text-slate-600';
    return <p className={`whitespace-pre-wrap break-words rounded text-sm leading-relaxed ${cls}`}>{text}</p>;
}

function ChangeCard({ comparisonId, change: c, view, onPatched }: { comparisonId: string; change: ComparisonChange; view: View; onPatched: (id: string, p: Partial<ComparisonChange>) => void }) {
    const { error: showError } = useToast();
    const [note, setNote] = useState(c.reviewNote ?? '');
    const [busy, setBusy] = useState(false);
    const path = c.targetPath ?? c.sourcePath ?? `Bölüm ${c.seq + 1}`;

    const review = async (r: ChangeReview) => {
        setBusy(true);
        try {
            const u = await comparisonsApi.review(comparisonId, c.id, r, r === 'OPEN' ? undefined : note);
            onPatched(c.id, u);
            if (r === 'OPEN') setNote('');
        } catch (e) { showError('Kaydedilemedi', e instanceof Error ? e.message : 'Beklenmeyen hata'); } finally { setBusy(false); }
    };

    const sourceBody = c.kind === 'MODIFIED' && c.ops ? <Ops ops={c.ops} show="source" />
        : c.kind === 'REMOVED' ? <Plain text={c.sourceText} tone="del" />
        : c.kind === 'ADDED' ? <Plain text={null} />
        : <Plain text={c.targetText} tone="muted" />;
    const targetBody = c.kind === 'MODIFIED' && c.ops ? <Ops ops={c.ops} show="target" />
        : c.kind === 'ADDED' ? <Plain text={c.targetText} tone="add" />
        : c.kind === 'REMOVED' ? <Plain text={null} />
        : <Plain text={c.targetText} tone="muted" />;
    const unifiedBody = c.kind === 'MODIFIED' && c.ops ? <Ops ops={c.ops} show="both" />
        : c.kind === 'ADDED' ? <Plain text={c.targetText} tone="add" />
        : c.kind === 'REMOVED' ? <Plain text={c.sourceText} tone="del" />
        : <Plain text={c.targetText} tone="muted" />;

    return (
        <article id={`chg-${c.seq}`} className="scroll-mt-4 rounded-xl border border-slate-200 bg-white">
            <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
                <span className={`h-2 w-2 rounded-full ${KIND_DOT[c.kind]}`} aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-800">{path}</h3>
                <StatusBadge variant={CHANGE_KIND_VARIANT[c.kind]} size="sm">{CHANGE_KIND_LABEL[c.kind]}</StatusBadge>
                {c.sourcePath && c.targetPath && c.sourcePath !== c.targetPath && <span className="text-xs text-slate-500">(kaynakta: {c.sourcePath})</span>}
                {c.kind === 'MOVED' && <span className="text-xs text-slate-500">metin aynı, sırası değişti</span>}
                {c.signals.map(sg => <span key={sg} className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-800">{SIGNAL_LABEL[sg]}</span>)}
                {c.similarity !== null && c.kind === 'MODIFIED' && <span className="ml-auto text-xs text-slate-400">%{Math.round(c.similarity * 100)} benzer</span>}
            </header>
            <div className="px-4 py-3">
                {view === 'side' ? (
                    <div className="grid gap-4 md:grid-cols-2">
                        <div><div className="mb-1 text-[11px] font-semibold uppercase text-slate-400">Kaynak</div>{sourceBody}</div>
                        <div><div className="mb-1 text-[11px] font-semibold uppercase text-slate-400">Hedef</div>{targetBody}</div>
                    </div>
                ) : unifiedBody}
                {c.signalDetail && (
                    <dl className="mt-3 space-y-1 rounded-lg bg-violet-50/60 px-3 py-2 text-xs">
                        {c.signals.filter(sg => SIGNAL_DETAIL_KEY[sg] && c.signalDetail?.[SIGNAL_DETAIL_KEY[sg]!]).map(sg => {
                            const d = c.signalDetail![SIGNAL_DETAIL_KEY[sg]!]!;
                            return (
                                <div key={sg} className="flex flex-wrap gap-x-2">
                                    <dt className="font-semibold text-violet-900">{SIGNAL_LABEL[sg]}:</dt>
                                    <dd className="text-slate-700">
                                        {d.removed.length ? <span className="text-red-700">{d.removed.join(', ')}</span> : <span className="text-slate-400">—</span>}
                                        {' → '}
                                        {d.added.length ? <span className="text-emerald-700">{d.added.join(', ')}</span> : <span className="text-slate-400">—</span>}
                                    </dd>
                                </div>
                            );
                        })}
                    </dl>
                )}
            </div>
            {c.aiSeverity && (
                <div className="mx-4 mb-3 rounded-lg border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-xs">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-indigo-900">Yapay zekâ önerisi</span>
                        <StatusBadge size="sm" variant={AI_SEVERITY_VARIANT[c.aiSeverity]}>{AI_SEVERITY_LABEL[c.aiSeverity]}</StatusBadge>
                        {c.aiCategory && <span className="text-indigo-800">{AI_CATEGORY_LABEL[c.aiCategory] ?? c.aiCategory}</span>}
                    </div>
                    <p className="text-slate-700">{c.aiExplanation}</p>
                    {c.aiQuote && (
                        <p className="mt-1 text-slate-500">
                            Dayanak: “{c.aiQuote}”{' '}
                            {c.aiQuoteVerified
                                ? <span className="text-emerald-700">(metinde bulundu)</span>
                                : <span className="font-medium text-amber-700">(alıntı metinde bulunamadı — yorumu dikkatle doğrulayın)</span>}
                        </p>
                    )}
                </div>
            )}
            {c.kind !== 'UNCHANGED' && (
                <footer className="flex flex-wrap items-end gap-2 border-t border-slate-100 px-4 py-2">
                    <div className="min-w-[220px] flex-1"><Input aria-label="Değerlendirme notu" placeholder="Not (isteğe bağlı)" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} disabled={busy} /></div>
                    <Button size="sm" variant={c.review === 'CONFIRMED' ? 'primary' : 'outline'} onClick={() => review('CONFIRMED')} disabled={busy}>Önemli</Button>
                    <Button size="sm" variant={c.review === 'DISMISSED' ? 'primary' : 'outline'} onClick={() => review('DISMISSED')} disabled={busy}>Önemsiz</Button>
                    {c.review !== 'OPEN' && <Button size="sm" variant="ghost" onClick={() => review('OPEN')} disabled={busy}>Sıfırla</Button>}
                    {c.review !== 'OPEN' && <span className="w-full text-[11px] text-slate-400">{REVIEW_LABEL[c.review]} · {personName(c.reviewedBy)} · {fmtDateTime(c.reviewedAt)}</span>}
                </footer>
            )}
        </article>
    );
}

function AiPanel({ comparisonId, status, onStarted }: { comparisonId: string; status: AiStatus; onStarted: () => void }) {
    const { hasPermission } = useAuth();
    const { error: showError } = useToast();
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const run = status.latestRun;
    const active = run?.status === 'QUEUED' || run?.status === 'RUNNING';
    if (!hasPermission('document:compare:ai') && !run) return null;

    const start = async () => {
        setBusy(true);
        try { await comparisonsApi.aiRequest(comparisonId); setConfirm(false); onStarted(); } catch (e) { showError('Analiz başlatılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata'); } finally { setBusy(false); }
    };
    const masked = run?.maskedCounts ? Object.entries(run.maskedCounts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${PII_LABEL[k] ?? k}`).join(', ') : '';

    return (
        <section aria-label="Yapay zekâ analizi" className="mb-4 rounded-xl border border-indigo-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h2 className="text-sm font-semibold text-slate-800">Yapay zekâ analizi <span className="font-normal text-slate-500">(isteğe bağlı, öneri niteliğinde)</span></h2>
                    <p className="mt-0.5 text-xs text-slate-500">Deterministik sonuç değişmez; model yalnız değişen bölümler için önem ve kısa açıklama önerir.</p>
                </div>
                {hasPermission('document:compare:ai') && (
                    <Button size="sm" variant={run?.status === 'DONE' ? 'outline' : 'primary'} disabled={!status.allowed || active} loading={active}
                        onClick={() => setConfirm(true)}>
                        {active ? 'Analiz sürüyor' : run?.status === 'DONE' ? 'Yeniden analiz et' : 'Analizi başlat'}
                    </Button>
                )}
            </div>
            {!status.allowed && status.reason && !active && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">{status.reason}</p>}
            {run?.status === 'FAILED' && <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800"><strong>Son analiz tamamlanamadı:</strong> {run.error}. Deterministik sonuç geçerlidir.</p>}
            {run?.status === 'DONE' && (
                <div className="mt-3 space-y-2">
                    {run.summary && <p className="rounded-lg bg-indigo-50/60 px-3 py-2 text-sm text-slate-800">{run.summary}</p>}
                    <p className="text-xs text-slate-500">
                        Model: {run.model ?? '—'} ({run.external ? 'harici servis' : 'kurum içi'}) · {run.sentChanges} değişiklik gönderildi
                        {run.skippedChanges ? ` · ${run.skippedChanges} değişiklik boyut sınırı nedeniyle gönderilmedi` : ''}
                        {masked ? ` · maskelenen: ${masked}` : ''}
                        {run.rejected ? ` · ${run.rejected} geçersiz model kaydı atıldı` : ''}
                        {' '}· {personName(run.createdBy)}, {fmtDateTime(run.finishedAt)}
                    </p>
                    <p className="text-xs text-slate-500">Yapay zekâ yanılabilir: her öneriyi kaynak metinle doğrulayın. Dayanağı metinde bulunamayan öneriler ayrıca işaretlenir.</p>
                </div>
            )}
            {confirm && (
                <Modal open onClose={() => !busy && setConfirm(false)} title="Yapay zekâ analizini başlat"
                    footer={<div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setConfirm(false)} disabled={busy}>Vazgeç</Button>
                        <Button size="sm" variant="primary" onClick={start} loading={busy}>Gönder ve analiz et</Button>
                    </div>}>
                    <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                        <li>Değişen, eklenen ve silinen bölümlerin metni <strong>{status.external ? 'harici yapay zekâ servisine' : 'kurum içi yapay zekâ modeline'}</strong> gönderilir{status.model ? ` (${status.model})` : ''}. Değişmeyen bölümler gönderilmez.</li>
                        <li>TCKN, IBAN, kart numarası, e-posta ve telefon numarası gönderimden önce maskelenir. <strong>Ad-soyad gibi serbest metin kişisel veriler otomatik maskelenemez.</strong></li>
                        <li>Gönderim (ne kadar, hangi modele) denetim kaydına yazılır; içerik kayda yazılmaz.</li>
                        <li>Sonuç yalnız öneridir; hiçbir kayıt otomatik değişmez.</li>
                    </ul>
                </Modal>
            )}
        </section>
    );
}

const fmtBytes = (n: number | null) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Rapor indirme (PDF/DOCX/XLSX/HTML) + geçmiş. Rapor her indirmede yeniden üretilir; geçmiş denetim kayıtlarından gelir. */
function ReportPanel({ comparisonId, code, aiRunning }: { comparisonId: string; code: string; aiRunning: boolean }) {
    const { hasPermission } = useAuth();
    const { error: showError, success } = useToast();
    const [busy, setBusy] = useState<ReportFormat | null>(null);
    const [history, setHistory] = useState<ReportHistoryEntry[] | null>(null);
    const [open, setOpen] = useState(false);
    const allowed = hasPermission('document:report:export');

    const loadHistory = useCallback(async () => {
        try { setHistory(await comparisonsApi.reportHistory(comparisonId)); } catch { setHistory(null); }
    }, [comparisonId]);
    useEffect(() => { if (!allowed) return; loadHistory(); }, [allowed, loadHistory]);

    if (!allowed) {
        return <p className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-500">Rapor indirme yetkiniz yok (document:report:export).</p>;
    }

    const download = async (format: ReportFormat) => {
        setBusy(format);
        try {
            const { blob, fileName } = await comparisonsApi.report(comparisonId, format);
            saveBlob(blob, fileName || `${code}-karsilastirma-raporu.${format}`);
            success('Rapor hazırlandı', REPORT_FORMAT_LABEL[format]);
            loadHistory();
        } catch (e) { showError('Rapor alınamadı', e instanceof Error ? e.message : 'Beklenmeyen hata'); } finally { setBusy(null); }
    };

    return (
        <section aria-label="Rapor" className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-sm font-semibold text-slate-800">Rapor</h2>
                    <p className="mt-0.5 text-xs text-slate-500">Özet, sinyaller, değişiklikler, değerlendirmeleriniz ve (varsa) AI önerileri. Her sayfada gizlilik sınıfı yazılır.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {(['pdf', 'docx', 'xlsx', 'html'] as ReportFormat[]).map(f => (
                        <Button key={f} size="sm" variant={f === 'pdf' ? 'primary' : 'outline'} loading={busy === f} disabled={!!busy} onClick={() => download(f)}>
                            {REPORT_FORMAT_LABEL[f]}
                        </Button>
                    ))}
                </div>
            </div>
            {aiRunning && <p className="mt-2 text-xs text-amber-700">AI analizi sürüyor; şimdi alınan rapor AI önerilerini içermez.</p>}
            <div className="mt-3 border-t border-slate-100 pt-2">
                <button type="button" className="text-xs font-medium text-blue-700 hover:underline" aria-expanded={open} onClick={() => setOpen(o => !o)}>
                    Rapor geçmişi {history ? `(${history.length})` : ''} {open ? '▲' : '▼'}
                </button>
                {open && (
                    history === null ? <p className="mt-2 text-xs text-slate-500">Geçmiş yüklenemedi.</p>
                        : history.length === 0 ? <p className="mt-2 text-xs text-slate-500">Henüz rapor alınmadı.</p>
                            : (
                                <table className="mt-2 w-full text-left text-xs">
                                    <thead className="text-slate-500"><tr><th className="py-1 pr-2 font-medium">Tarih</th><th className="pr-2 font-medium">Biçim</th><th className="pr-2 font-medium">Alan</th><th className="pr-2 font-medium">İçerik</th><th className="font-medium">Bütünlük (SHA-256)</th></tr></thead>
                                    <tbody>
                                        {history.map(h => (
                                            <tr key={h.id} className="border-t border-slate-100 text-slate-700">
                                                <td className="py-1 pr-2 whitespace-nowrap">{fmtDateTime(h.createdAt)}</td>
                                                <td className="pr-2">{h.formatLabel}{h.bytes != null ? <span className="text-slate-400"> · {fmtBytes(h.bytes)}</span> : null}</td>
                                                <td className="pr-2">{h.user ?? '—'}</td>
                                                <td className="pr-2">{h.changes ?? 0} değişiklik{h.includesAi ? ' · AI önerili' : ''}</td>
                                                <td className="font-mono text-[10px] text-slate-500" title={h.sha256 ?? ''}>{h.sha256 ? `${h.sha256.slice(0, 16)}…` : '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )
                )}
                {open && <p className="mt-2 text-[11px] text-slate-400">Rapor dosyaları sunucuda saklanmaz; geçmiş, denetim kaydındaki indirme olaylarıdır. Aynı karşılaştırma sonradan değerlendirilirse yeni rapor farklı olabilir.</p>}
            </div>
        </section>
    );
}
