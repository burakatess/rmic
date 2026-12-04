'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PageShell, PageHeader, Button, DataTable, StatusBadge, Input, Select } from '@/components/ui';
import type { ColumnDef } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { PermissionGate } from '@/components/auth';
import {
    documentsApi, comparisonsApi, ACCEPT_EXTENSIONS, COMPARE_STATUS_VARIANT, CLASS_VARIANT, EXTRACT_LABEL, fmtBytes,
    type ComparisonHeader, type CompareSide, type DocDetail, type DocListItem, type DocMeta, type DocClassification, type TempUpload,
} from '@/lib/documents-api';

const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export default function ComparePage() {
    return (
        <PermissionGate permission="document:compare" fallback={
            <PageShell><div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Doküman karşılaştırma yetkiniz yok (document:compare). Erişim için sistem yöneticinize başvurun.</div></PageShell>
        }>
            <CompareHome />
        </PermissionGate>
    );
}

function CompareHome() {
    const router = useRouter();
    const { error: showError } = useToast();
    const [meta, setMeta] = useState<DocMeta | null>(null);
    const [source, setSource] = useState<CompareSide | null>(null);
    const [target, setTarget] = useState<CompareSide | null>(null);
    const [creating, setCreating] = useState(false);
    const [rows, setRows] = useState<ComparisonHeader[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [loading, setLoading] = useState(true);

    useEffect(() => { documentsApi.meta().then(setMeta).catch(() => undefined); }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const r = await comparisonsApi.list(page, pageSize);
            setRows(r.data); setTotal(r.total);
        } catch (e) {
            showError('Hata', e instanceof Error ? e.message : 'Karşılaştırmalar yüklenemedi.');
        } finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page, pageSize]);
    useEffect(() => { load(); }, [load]);
    const pending = rows.some(r => r.status === 'QUEUED' || r.status === 'RUNNING');
    useEffect(() => {
        if (!pending) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [pending, load]);

    const create = async () => {
        if (!source || !target) return;
        setCreating(true);
        try {
            const c = await comparisonsApi.create(source, target);
            router.push(`/documents/compare/${c.id}`);
        } catch (e) {
            showError('Karşılaştırma başlatılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata');
        } finally { setCreating(false); }
    };

    const columns: ColumnDef<ComparisonHeader>[] = [
        { key: 'code', header: 'Kod', defaultWidth: 130, render: (c) => <span className="font-mono text-xs text-slate-700">{c.code}</span> },
        {
            key: 'sides', header: 'Kaynak → Hedef', defaultWidth: 420, render: (c) => (
                <div className="min-w-0 text-xs">
                    <div className="truncate text-slate-700">{c.sourceLabel}</div>
                    <div className="truncate text-slate-500">→ {c.targetLabel}</div>
                </div>
            ),
        },
        { key: 'status', header: 'Durum', defaultWidth: 120, render: (c) => <StatusBadge variant={COMPARE_STATUS_VARIANT[c.status]} size="sm">{c.statusLabel}</StatusBadge> },
        {
            key: 'summary', header: 'Özet', defaultWidth: 220, render: (c) => c.summary ? (
                <span className="text-xs text-slate-600">
                    %{Math.round(c.summary.similarity * 100)} benzer · <span className="text-amber-700">{c.summary.modified} değişti</span> · <span className="text-emerald-700">{c.summary.added} eklendi</span> · <span className="text-red-700">{c.summary.removed} silindi</span>
                </span>
            ) : <span className="text-xs text-slate-400">{c.error ?? '—'}</span>,
        },
        { key: 'class', header: 'Gizlilik', defaultWidth: 110, render: (c) => <StatusBadge variant={CLASS_VARIANT[c.classification]} size="sm">{c.classificationLabel}</StatusBadge> },
        { key: 'created', header: 'Oluşturma', defaultWidth: 130, render: (c) => <span className="text-xs text-slate-500">{fmtDateTime(c.createdAt)}</span> },
    ];

    return (
        <PageShell>
            <PageHeader
                title="Doküman Karşılaştırma"
                description="İki doküman sürümünü veya bir sürümü geçici yüklenen bir dosyayla bölüm bölüm karşılaştırın. Bu ekran yapay zekâ kullanmaz: sonuç kural tabanlı ve tekrarlanabilirdir."
                breadcrumbs={[{ label: 'Doküman Yönetimi', href: '/documents' }, { label: 'Karşılaştırma' }]}
            />

            <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="mb-3 text-sm font-semibold text-slate-800">Yeni karşılaştırma</h2>
                <div className="grid gap-4 md:grid-cols-2">
                    <SidePicker title="Kaynak (eski)" meta={meta} onChange={setSource} />
                    <SidePicker title="Hedef (yeni)" meta={meta} onChange={setTarget} />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-500">Geçici dosyalar yalnız size görünür; saklama süresi dolunca dosya ve karşılaştırma metinleri silinir (özet sayılar kalır).</p>
                    <Button variant="primary" size="sm" onClick={create} loading={creating} disabled={!source || !target}>Karşılaştır</Button>
                </div>
            </section>

            <DataTable
                columns={columns}
                data={rows}
                rowKey={(c) => c.id}
                onRowClick={(c) => router.push(`/documents/compare/${c.id}`)}
                loading={loading}
                totalCount={total}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
                storageKey="document-comparisons"
                onRefresh={load}
                emptyTitle="Henüz karşılaştırma yok"
                emptyDescription="Yukarıdan iki taraf seçip karşılaştırma başlatın."
                toolbar={<h2 className="text-sm font-semibold text-slate-800">Karşılaştırmalarım</h2>}
            />
        </PageShell>
    );
}

type Mode = 'doc' | 'file';

function SidePicker({ title, meta, onChange }: { title: string; meta: DocMeta | null; onChange: (s: CompareSide | null) => void }) {
    const [mode, setMode] = useState<Mode>('doc');
    return (
        <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</span>
                <div role="tablist" aria-label={`${title} türü`} className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                    {(['doc', 'file'] as Mode[]).map(m => (
                        <button key={m} role="tab" aria-selected={mode === m} type="button"
                            onClick={() => { setMode(m); onChange(null); }}
                            className={`rounded-md px-2.5 py-1 font-medium ${mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                            {m === 'doc' ? 'Depodaki doküman' : 'Dosya yükle'}
                        </button>
                    ))}
                </div>
            </div>
            {mode === 'doc' ? <DocVersionPicker onChange={onChange} /> : <TempFilePicker meta={meta} onChange={onChange} />}
        </div>
    );
}

function DocVersionPicker({ onChange }: { onChange: (s: CompareSide | null) => void }) {
    const { error: showError } = useToast();
    const [q, setQ] = useState('');
    const [results, setResults] = useState<DocListItem[]>([]);
    const [doc, setDoc] = useState<DocDetail | null>(null);
    const [versionId, setVersionId] = useState('');
    const uid = useId();

    useEffect(() => {
        if (doc) return;
        const t = setTimeout(async () => {
            try { setResults((await documentsApi.list({ q: q.trim() || undefined, pageSize: 8 })).data); } catch { setResults([]); }
        }, 300);
        return () => clearTimeout(t);
    }, [q, doc]);

    const pick = async (id: string) => {
        try {
            const d = await documentsApi.get(id);
            setDoc(d);
            const first = d.versions.find(v => v.scanStatus === 'CLEAN' && v.extractStatus === 'DONE');
            setVersionId(first?.id ?? '');
            onChange(first ? { versionId: first.id } : null);
        } catch (e) {
            showError('Doküman açılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata');
        }
    };

    if (doc) {
        const options = doc.versions.map(v => {
            const ok = v.scanStatus === 'CLEAN' && v.extractStatus === 'DONE';
            const why = v.scanStatus !== 'CLEAN' ? v.scanLabel : v.extractStatus !== 'DONE' ? `metin: ${EXTRACT_LABEL[v.extractStatus]}` : '';
            return { value: v.id, label: `v${v.versionNo} — ${v.fileName}${ok ? '' : ` (kullanılamaz: ${why})`}`, disabled: !ok };
        });
        return (
            <div className="space-y-2">
                <div className="flex items-start justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-2 text-sm">
                    <div className="min-w-0"><div className="font-mono text-xs text-slate-500">{doc.code}</div><div className="truncate font-medium text-slate-800">{doc.title}</div></div>
                    <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => { setDoc(null); setVersionId(''); onChange(null); }}>Değiştir</button>
                </div>
                <Select id={`${uid}-version`} label="Sürüm" options={options} value={versionId} placeholder={options.some(o => !o.disabled) ? undefined : 'Kullanılabilir sürüm yok'}
                    onChange={e => { setVersionId(e.target.value); onChange(e.target.value ? { versionId: e.target.value } : null); }} />
            </div>
        );
    }
    return (
        <div>
            <Input aria-label="Doküman ara" placeholder="Başlık, kod veya metin ara…" value={q} onChange={e => setQ(e.target.value)} maxLength={200} />
            <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-100">
                {results.length === 0 && <li className="px-2.5 py-2 text-xs text-slate-400">Sonuç yok</li>}
                {results.map(d => (
                    <li key={d.id}>
                        <button type="button" onClick={() => pick(d.id)} className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm hover:bg-slate-50">
                            <span className="min-w-0"><span className="mr-2 font-mono text-xs text-slate-500">{d.code}</span><span className="text-slate-800">{d.title}</span></span>
                            <span className="shrink-0 text-xs text-slate-400">{d._count?.versions ?? 1} sürüm</span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function TempFilePicker({ meta, onChange }: { meta: DocMeta | null; onChange: (s: CompareSide | null) => void }) {
    const { error: showError } = useToast();
    const fileRef = useRef<HTMLInputElement>(null);
    const [classification, setClassification] = useState<DocClassification>('INTERNAL');
    const [progress, setProgress] = useState<number | null>(null);
    const [temp, setTemp] = useState<TempUpload | null>(null);
    const uid = useId();

    useEffect(() => {
        if (!temp || temp.ready || temp.failed) return;
        const t = setInterval(async () => {
            try { setTemp(await comparisonsApi.temp(temp.id)); } catch { /* bir sonraki turda tekrar */ }
        }, 2500);
        return () => clearInterval(t);
    }, [temp]);

    useEffect(() => {
        // Tarama sürerken de seçilebilir (karşılaştırma işi dosyayı bekler); başarısızsa seçim kaldırılır.
        onChange(temp && !temp.failed ? { tempUploadId: temp.id } : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [temp?.id, temp?.failed]);

    const upload = async (file: File | null) => {
        if (!file) return;
        const form = new FormData();
        form.append('file', file);
        form.append('classification', classification);
        setProgress(0);
        try {
            setTemp(await comparisonsApi.uploadTemp(form, setProgress).promise);
        } catch (e) {
            showError('Yüklenemedi', e instanceof Error ? e.message : 'Yükleme başarısız');
            if (fileRef.current) fileRef.current.value = '';
        } finally { setProgress(null); }
    };

    const remove = async () => {
        if (!temp) return;
        try { await comparisonsApi.removeTemp(temp.id); } catch { /* süresi dolmuş olabilir */ }
        setTemp(null);
        if (fileRef.current) fileRef.current.value = '';
    };

    if (temp) {
        const state = temp.failed
            ? { v: 'critical' as const, t: temp.scanStatus === 'INFECTED' ? 'Zararlı — karantinada' : temp.extractError ?? 'Kullanılamıyor' }
            : temp.ready ? { v: 'success' as const, t: 'Hazır' } : { v: 'info' as const, t: temp.scanStatus === 'PENDING' ? 'Virüs taraması sürüyor…' : 'Metin çıkarılıyor…' };
        return (
            <div className="space-y-2 rounded-md bg-slate-50 px-2.5 py-2 text-sm">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="truncate font-medium text-slate-800">{temp.fileName}</div><div className="text-xs text-slate-500">{fmtBytes(temp.sizeBytes)} · {temp.classificationLabel} · silinme: {fmtDateTime(temp.expiresAt)}</div></div>
                    <button type="button" className="text-xs text-red-700 hover:underline" onClick={remove}>Kaldır</button>
                </div>
                <StatusBadge variant={state.v} size="sm">{state.t}</StatusBadge>
            </div>
        );
    }
    return (
        <div className="space-y-2">
            <Select id={`${uid}-class`} label="Gizlilik sınıfı" options={(meta?.classifications ?? [{ value: 'INTERNAL', label: 'Kurum İçi' }]).map(c => ({ value: c.value, label: c.label }))}
                value={classification} onChange={e => setClassification(e.target.value as DocClassification)} disabled={progress !== null} />
            <input ref={fileRef} type="file" accept={ACCEPT_EXTENSIONS} aria-label="Karşılaştırılacak dosya" disabled={progress !== null}
                onChange={e => upload(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200" />
            <p className="text-xs text-slate-500">PDF, DOCX, XLSX, PPTX, TXT, MD, CSV · en fazla {meta?.maxFileMb ?? 10} MB. Dosya virüs taramasından geçer; depoya eklenmez.</p>
            {progress !== null && <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} /></div>}
        </div>
    );
}
