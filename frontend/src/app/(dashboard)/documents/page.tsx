'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PageShell, PageHeader, Button, DataTable, Modal, StatusBadge, Input, Select, Textarea } from '@/components/ui';
import type { ColumnDef } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { PermissionGate, useAuth } from '@/components/auth';
import {
    documentsApi, ACCEPT_EXTENSIONS, CLASS_VARIANT, DOC_STATUS_LABEL, DOC_STATUS_VARIANT, DOC_TYPE_LABEL, SCAN_VARIANT, personName, fmtBytes,
    type DocListItem, type DocMeta, type DocStatus, type DocClassification, type DocType,
} from '@/lib/documents-api';

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('tr-TR') : '—');
const STATUS_OPTIONS = (['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED'] as DocStatus[]).map(s => ({ value: s, label: DOC_STATUS_LABEL[s] }));
const TYPE_OPTIONS = (Object.keys(DOC_TYPE_LABEL) as DocType[]).map(t => ({ value: t, label: DOC_TYPE_LABEL[t] }));

export default function DocumentsPage() {
    return (
        <PermissionGate permission="document:view" fallback={
            <PageShell><div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Doküman deposunu görüntüleme yetkiniz yok. Erişim için sistem yöneticinize başvurun.</div></PageShell>
        }>
            <DocumentsRepository />
        </PermissionGate>
    );
}

function DocumentsRepository() {
    const router = useRouter();
    const { hasPermission } = useAuth();
    const { error: showError } = useToast();
    const [meta, setMeta] = useState<DocMeta | null>(null);
    const [rows, setRows] = useState<DocListItem[]>([]);
    const [total, setTotal] = useState(0);
    const [fullText, setFullText] = useState(false);
    const [loading, setLoading] = useState(true);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [q, setQ] = useState('');
    const [qApplied, setQApplied] = useState('');
    const [status, setStatus] = useState('');
    const [classification, setClassification] = useState('');
    const [docType, setDocType] = useState('');
    const [uploadOpen, setUploadOpen] = useState(false);

    useEffect(() => {
        const t = setTimeout(() => { setQApplied(q.trim()); setPage(1); }, 350);
        return () => clearTimeout(t);
    }, [q]);

    const loadMeta = useCallback(async () => {
        try { setMeta(await documentsApi.meta()); } catch { /* banner gösterilmez; liste yine yüklenir */ }
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await documentsApi.list({
                q: qApplied || undefined, status: (status || undefined) as DocStatus | undefined,
                classification: (classification || undefined) as DocClassification | undefined, docType: (docType || undefined) as DocType | undefined,
                page, pageSize,
            });
            setRows(res.data); setTotal(res.total); setFullText(res.searchedFullText);
        } catch (e) {
            showError('Hata', e instanceof Error ? e.message : 'Dokümanlar yüklenemedi.');
            setRows([]); setTotal(0);
        } finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [qApplied, status, classification, docType, page, pageSize]);

    useEffect(() => { loadMeta(); }, [loadMeta]);
    useEffect(() => { load(); }, [load]);

    // Taramada/çıkarmada bekleyen satır varsa listeyi kendiliğinden tazele.
    const pending = rows.some(r => r.currentVersion && (r.currentVersion.scanStatus === 'PENDING' || r.currentVersion.extractStatus === 'PENDING' && r.currentVersion.scanStatus === 'CLEAN'));
    useEffect(() => {
        if (!pending) return;
        const t = setInterval(load, 5000);
        return () => clearInterval(t);
    }, [pending, load]);

    const columns: ColumnDef<DocListItem>[] = useMemo(() => [
        { key: 'code', header: 'Kod', defaultWidth: 130, render: (d) => <span className="font-mono text-xs text-slate-700">{d.code}</span> },
        {
            key: 'title', header: 'Başlık', defaultWidth: 320, render: (d) => (
                <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{d.title}</div>
                    {d.tags?.length ? <div className="mt-0.5 flex flex-wrap gap-1">{d.tags.slice(0, 4).map(t => <span key={t} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{t}</span>)}</div> : null}
                </div>
            ),
        },
        { key: 'type', header: 'Tür', defaultWidth: 130, render: (d) => <span className="text-xs text-slate-600">{DOC_TYPE_LABEL[d.docType] ?? d.docType}</span> },
        { key: 'class', header: 'Gizlilik', defaultWidth: 120, render: (d) => <StatusBadge variant={CLASS_VARIANT[d.classification]} size="sm">{d.classificationLabel}</StatusBadge> },
        { key: 'status', header: 'Durum', defaultWidth: 110, render: (d) => <StatusBadge variant={DOC_STATUS_VARIANT[d.status]} size="sm">{DOC_STATUS_LABEL[d.status]}</StatusBadge> },
        {
            key: 'version', header: 'Güncel Sürüm', defaultWidth: 190, render: (d) => d.currentVersion ? (
                <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-semibold text-slate-700">v{d.currentVersion.versionNo}</span>
                    <StatusBadge variant={SCAN_VARIANT[d.currentVersion.scanStatus]} size="sm">{d.currentVersion.scanLabel}</StatusBadge>
                </div>
            ) : <span className="text-xs text-slate-400">—</span>,
        },
        { key: 'owner', header: 'Sahip', defaultWidth: 140, render: (d) => <span className="text-xs text-slate-600">{personName(d.owner)}</span> },
        { key: 'dir', header: 'Direktörlük', defaultWidth: 150, hideable: true, render: (d) => <span className="text-xs text-slate-600">{d.directorate?.name ?? '—'}</span> },
        { key: 'updated', header: 'Güncelleme', defaultWidth: 110, render: (d) => <span className="text-xs text-slate-500">{fmtDate(d.updatedAt)}</span> },
    ], []);

    const scannerDown = meta && (!meta.scanner.configured || !meta.scanner.reachable);

    return (
        <PageShell>
            <PageHeader
                title="Doküman Deposu"
                description="Politika, prosedür ve mevzuat dokümanları: sürümleme, virüs taraması, yayın onayı ve Türkçe tam metin arama."
                breadcrumbs={[{ label: 'Doküman Yönetimi' }, { label: 'Doküman Deposu' }]}
                actions={hasPermission('document:create') ? <Button variant="primary" size="sm" onClick={() => setUploadOpen(true)}>Doküman Yükle</Button> : undefined}
            />

            {scannerDown && (
                <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    <strong>Virüs tarayıcısına ulaşılamıyor.</strong> Yeni yüklenen dosyalar taranana kadar karantinada bekler; indirilemez, içeriği gösterilmez ve onaya gönderilemez. Tarayıcı geri geldiğinde tarama kendiliğinden yeniden denenir.
                </div>
            )}

            <DataTable
                columns={columns}
                data={rows}
                rowKey={(d) => d.id}
                onRowClick={(d) => router.push(`/documents/${d.id}`)}
                loading={loading}
                totalCount={total}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
                storageKey="documents-repository"
                onRefresh={load}
                emptyTitle={qApplied || status || classification || docType ? 'Filtreye uyan doküman yok' : 'Henüz doküman yok'}
                emptyDescription={qApplied || status || classification || docType ? 'Arama metnini veya filtreleri değiştirin.' : 'İlk dokümanı yükleyerek depoyu oluşturun.'}
                toolbar={
                    <div className="flex flex-wrap items-end gap-2">
                        <div className="w-72">
                            <Input aria-label="Doküman ara" placeholder="Başlık, kod, etiket veya metin içinde ara…" value={q} onChange={e => setQ(e.target.value)} maxLength={200} />
                        </div>
                        <div className="w-40"><Select aria-label="Durum" placeholder="Tüm durumlar" options={STATUS_OPTIONS} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} /></div>
                        <div className="w-40"><Select aria-label="Gizlilik" placeholder="Tüm sınıflar" options={(meta?.classifications ?? []).map(c => ({ value: c.value, label: c.label }))} value={classification} onChange={e => { setClassification(e.target.value); setPage(1); }} /></div>
                        <div className="w-44"><Select aria-label="Tür" placeholder="Tüm türler" options={TYPE_OPTIONS} value={docType} onChange={e => { setDocType(e.target.value); setPage(1); }} /></div>
                        {qApplied && fullText && <span className="text-xs text-slate-500">Metin içi (Türkçe) arama sonuçları dahil</span>}
                    </div>
                }
            />

            {uploadOpen && meta && (
                <UploadModal meta={meta} onClose={() => setUploadOpen(false)} onDone={(id) => { setUploadOpen(false); router.push(`/documents/${id}`); }} />
            )}
        </PageShell>
    );
}

function UploadModal({ meta, onClose, onDone }: { meta: DocMeta; onClose: () => void; onDone: (id: string) => void }) {
    const { success, error: showError, info } = useToast();
    const fileRef = useRef<HTMLInputElement>(null);
    const abortRef = useRef<(() => void) | null>(null);
    const [file, setFile] = useState<File | null>(null);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [docType, setDocType] = useState<DocType>('POLICY');
    const [category, setCategory] = useState('');
    const [tags, setTags] = useState('');
    const [classification, setClassification] = useState<DocClassification>(meta.classifications.some(c => c.value === 'INTERNAL') ? 'INTERNAL' : (meta.classifications[0]?.value ?? 'INTERNAL'));
    const [effectiveDate, setEffectiveDate] = useState('');
    const [reviewDate, setReviewDate] = useState('');
    const [changeNote, setChangeNote] = useState('');
    const [progress, setProgress] = useState<number | null>(null);
    const [err, setErr] = useState('');

    const pick = (f: File | null) => {
        setErr('');
        if (!f) { setFile(null); return; }
        if (f.size > meta.maxFileMb * 1024 * 1024) { setErr(`Dosya ${meta.maxFileMb} MB sınırını aşıyor.`); setFile(null); return; }
        setFile(f);
        if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 300));
    };

    const submit = async () => {
        if (!file) { setErr('Dosya seçin.'); return; }
        if (title.trim().length < 3) { setErr('Başlık en az 3 karakter olmalı.'); return; }
        setErr('');
        const form = new FormData();
        form.append('file', file);
        form.append('title', title.trim());
        if (description.trim()) form.append('description', description.trim());
        form.append('docType', docType);
        if (category.trim()) form.append('category', category.trim());
        if (tags.trim()) form.append('tags', tags);
        form.append('classification', classification);
        if (effectiveDate) form.append('effectiveDate', effectiveDate);
        if (reviewDate) form.append('reviewDate', reviewDate);
        if (changeNote.trim()) form.append('changeNote', changeNote.trim());
        setProgress(0);
        const up = documentsApi.create(form, setProgress);
        abortRef.current = up.abort;
        try {
            const doc = await up.promise;
            success('Yüklendi', `${doc.code}: dosya karantinaya alındı; virüs taraması tamamlanınca kullanılabilir olacak.`);
            if (doc.duplicates?.length) info('Aynı içerik zaten var', `Bu dosyanın birebir aynısı: ${doc.duplicates.map(d => d.code).join(', ')}`);
            onDone(doc.id);
        } catch (e) {
            const m = e instanceof Error ? e.message : 'Yükleme başarısız';
            setErr(m);
            showError('Yüklenemedi', m);
        } finally { setProgress(null); abortRef.current = null; }
    };

    const busy = progress !== null;
    return (
        <Modal open onClose={() => (busy ? abortRef.current?.() : onClose())} size="lg" title="Doküman Yükle"
            description={`İzin verilen türler: PDF, DOCX, XLSX, PPTX, TXT, MD, CSV · en fazla ${meta.maxFileMb} MB. Makrolu, şifreli veya gömülü betik içeren dosyalar reddedilir.`}
            footer={<div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => (busy ? abortRef.current?.() : onClose())}>{busy ? 'Yüklemeyi İptal Et' : 'Vazgeç'}</Button>
                <Button variant="primary" size="sm" onClick={submit} loading={busy} disabled={!file}>Yükle</Button>
            </div>}>
            <div className="space-y-3">
                <div>
                    <label htmlFor="doc-file" className="block text-xs font-semibold text-slate-600 mb-1">Dosya *</label>
                    <input id="doc-file" ref={fileRef} type="file" accept={ACCEPT_EXTENSIONS} disabled={busy}
                        onChange={e => pick(e.target.files?.[0] ?? null)}
                        className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200" />
                    {file && <p className="mt-1 text-xs text-slate-500">{file.name} · {fmtBytes(file.size)}</p>}
                </div>
                <Input label="Başlık *" value={title} onChange={e => setTitle(e.target.value)} maxLength={300} disabled={busy} />
                <div className="grid grid-cols-2 gap-3">
                    <Select label="Doküman türü" options={TYPE_OPTIONS} value={docType} onChange={e => setDocType(e.target.value as DocType)} disabled={busy} />
                    <Select label="Gizlilik sınıfı" options={meta.classifications.map(c => ({ value: c.value, label: c.label }))} value={classification} onChange={e => setClassification(e.target.value as DocClassification)} disabled={busy}
                        hint={classification === 'CONFIDENTIAL' || classification === 'SECRET' ? 'Bu sınıfta içerik harici yapay zekâ servislerine gönderilmez.' : undefined} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Input label="Kategori" value={category} onChange={e => setCategory(e.target.value)} maxLength={120} disabled={busy} />
                    <Input label="Etiketler" hint="Virgülle ayırın" value={tags} onChange={e => setTags(e.target.value)} maxLength={1000} disabled={busy} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Input label="Yürürlük tarihi" type="date" value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} disabled={busy} />
                    <Input label="Gözden geçirme tarihi" type="date" value={reviewDate} onChange={e => setReviewDate(e.target.value)} disabled={busy} />
                </div>
                <Textarea label="Açıklama" rows={2} value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} disabled={busy} />
                <Input label="Sürüm notu" value={changeNote} onChange={e => setChangeNote(e.target.value)} maxLength={1000} disabled={busy} placeholder="Ör. İlk sürüm" />
                {busy && (
                    <div aria-live="polite">
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} /></div>
                        <p className="mt-1 text-xs text-slate-500">Yükleniyor… %{progress}</p>
                    </div>
                )}
                {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
            </div>
        </Modal>
    );
}
