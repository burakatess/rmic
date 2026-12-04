'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { PageShell, PageHeader, Button, Modal, StatusBadge, Tabs, Input, Select, Textarea, LoadingState, ErrorState } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { PermissionGate, useAuth } from '@/components/auth';
import { DocumentViewer } from '@/components/documents/DocumentViewer';
import api from '@/lib/api';
import type { DirectorateOption, UserOption } from '@/lib/api';
import {
    documentsApi, comparisonsApi, saveDownload, ACCEPT_EXTENSIONS, CLASS_VARIANT, DOC_STATUS_LABEL, DOC_STATUS_VARIANT, DOC_TYPE_LABEL, EXTRACT_LABEL, SCAN_VARIANT,
    personName, fmtBytes,
    type DocDetail, type DocVersion, type DocContent, type DocHistoryEntry, type DocMeta, type DocType, type DocClassification,
} from '@/lib/documents-api';

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDay = (d?: string | null) => (d ? new Date(d).toLocaleDateString('tr-TR') : '—');
const TYPE_OPTIONS = (Object.keys(DOC_TYPE_LABEL) as DocType[]).map(t => ({ value: t, label: DOC_TYPE_LABEL[t] }));

const ACTION_LABEL: Record<string, string> = {
    DOCUMENT_CREATE: 'Doküman oluşturuldu', DOCUMENT_VERSION_ADD: 'Yeni sürüm yüklendi', DOCUMENT_UPDATE: 'Bilgiler güncellendi',
    DOCUMENT_CLASSIFICATION_CHANGE: 'Gizlilik sınıfı değişti', DOCUMENT_DELETE: 'Doküman silindi', DOCUMENT_RESCAN: 'Yeniden tarama istendi',
    DOCUMENT_SCAN_CLEAN: 'Virüs taraması: temiz', DOCUMENT_SCAN_INFECTED: 'Virüs taraması: zararlı bulundu', DOCUMENT_SCAN_ERROR: 'Virüs taraması başarısız',
    DOCUMENT_EXTRACTED: 'Metin çıkarıldı', DOCUMENT_EXTRACT_EMPTY: 'Metin bulunamadı', DOCUMENT_EXTRACT_FAILED: 'Metin çıkarılamadı', DOCUMENT_DOWNLOAD: 'İndirildi',
    DOCUMENT_SUBMIT: 'Yayın onayına gönderildi', DOCUMENT_WITHDRAW: 'Onay talebi geri çekildi', DOCUMENT_PUBLISH: 'Onaylandı ve yayımlandı',
    DOCUMENT_REJECT: 'Yayın talebi reddedildi', DOCUMENT_ARCHIVE: 'Arşivlendi', DOCUMENT_RESTORE: 'Arşivden çıkarıldı',
    DOCUMENT_ACCESS_GRANT: 'Erişim paylaşıldı', DOCUMENT_ACCESS_REVOKE: 'Erişim kaldırıldı',
};
const DETAIL_LABEL: Record<string, string> = {
    status: 'Durum', reason: 'Gerekçe', note: 'Not', versionNo: 'Sürüm', fileName: 'Dosya', title: 'Başlık', classification: 'Gizlilik', signature: 'İmza',
    chunks: 'Bölüm sayısı', detail: 'Ayrıntı', canEdit: 'Düzenleyebilir', docType: 'Tür', effectiveDate: 'Yürürlük', reviewDate: 'Gözden geçirme',
    category: 'Kategori', tags: 'Etiketler', description: 'Açıklama', code: 'Kod',
};
const CLASS_LABEL: Record<string, string> = { PUBLIC: 'Halka Açık', INTERNAL: 'Kurum İçi', CONFIDENTIAL: 'Gizli', SECRET: 'Çok Gizli' };
/** Kimlik alanları (ownerId vb.) zaman çizelgesinde gösterilmez; enum değerleri Türkçe etikete çevrilir. */
const HIDDEN_DETAIL = new Set(['ownerId', 'directorateId']);
const showVal = (v: unknown, k?: string) => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
    if (Array.isArray(v)) return v.join(', ');
    const s = String(v);
    if (k === 'status') return DOC_STATUS_LABEL[s as keyof typeof DOC_STATUS_LABEL] ?? s;
    if (k === 'classification') return CLASS_LABEL[s] ?? s;
    if (k === 'docType') return DOC_TYPE_LABEL[s as DocType] ?? s;
    if ((k === 'effectiveDate' || k === 'reviewDate') && !isNaN(Date.parse(s))) return new Date(s).toLocaleDateString('tr-TR');
    return s;
};

type Tab = 'general' | 'versions' | 'content' | 'access' | 'history';
type Dialog = null | 'submit' | 'approve' | 'reject' | 'archive' | 'delete' | 'version' | 'edit';

export default function DocumentDetailPage() {
    return (
        <PermissionGate permission="document:view" fallback={<PageShell><div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Dokümanları görüntüleme yetkiniz yok.</div></PageShell>}>
            <DocumentDetail />
        </PermissionGate>
    );
}

function DocumentDetail() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const { success, error: showError } = useToast();
    const { hasPermission } = useAuth();
    // Önceki sürümle karşılaştırma: deterministik iş başlatılır, sonuç ekranına gidilir (yetki backend'de de denetlenir).
    const compareWithPrevious = hasPermission('document:compare') ? async (prev: DocVersion, v: DocVersion) => {
        try {
            const c = await comparisonsApi.create({ versionId: prev.id }, { versionId: v.id });
            router.push(`/documents/compare/${c.id}`);
        } catch (e) { showError('Karşılaştırma başlatılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata'); }
    } : undefined;
    const [doc, setDoc] = useState<DocDetail | null>(null);
    const [meta, setMeta] = useState<DocMeta | null>(null);
    const [loadErr, setLoadErr] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('general');
    const [dialog, setDialog] = useState<Dialog>(null);
    const [busy, setBusy] = useState(false);
    const [historyKey, setHistoryKey] = useState(0);
    const [viewVersionId, setViewVersionId] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            setDoc(await documentsApi.get(id));
            setLoadErr(null);
        } catch (e) {
            setLoadErr(e instanceof Error ? e.message : 'Doküman yüklenemedi');
        }
    }, [id]);
    useEffect(() => { load(); documentsApi.meta().then(setMeta).catch(() => undefined); }, [load]);

    const cv = doc?.currentVersion;
    const processing = !!cv && (cv.scanStatus === 'PENDING' || (cv.scanStatus === 'CLEAN' && cv.extractStatus === 'PENDING'));
    useEffect(() => {
        if (!processing) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [processing, load]);

    const run = async (fn: () => Promise<unknown>, okTitle: string, okMsg: string, after?: () => void) => {
        setBusy(true);
        try {
            await fn();
            success(okTitle, okMsg);
            setDialog(null);
            after ? after() : await load();
            setHistoryKey(k => k + 1);
        } catch (e) {
            showError('İşlem yapılamadı', e instanceof Error ? e.message : 'Beklenmeyen hata');
            await load();
        } finally { setBusy(false); }
    };

    const download = async (v: DocVersion) => {
        try { await saveDownload(id, v); setHistoryKey(k => k + 1); }
        catch (e) { showError('İndirilemedi', e instanceof Error ? e.message : 'Dosya indirilemedi'); }
    };

    if (loadErr && !doc) return <PageShell><ErrorState title="Doküman açılamadı" description={loadErr} onRetry={load} /></PageShell>;
    if (!doc) return <PageShell><LoadingState message="Doküman yükleniyor…" /></PageShell>;
    const can = doc.can;

    const actions = (
        <div className="flex flex-wrap gap-2">
            {cv && cv.usable && <Button size="sm" variant="primary" onClick={() => { setViewVersionId(cv.id); setTab('content'); }}>Görüntüle</Button>}
            {cv && can.download && cv.usable && <Button size="sm" variant="outline" onClick={() => download(cv)}>İndir (v{cv.versionNo})</Button>}
            {can.addVersion && <Button size="sm" variant="outline" onClick={() => setDialog('version')}>Yeni Sürüm</Button>}
            {can.edit && <Button size="sm" variant="outline" onClick={() => setDialog('edit')}>Düzenle</Button>}
            {can.submit && <Button size="sm" variant="primary" onClick={() => setDialog('submit')}>Onaya Gönder</Button>}
            {can.withdraw && <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => documentsApi.withdraw(id), 'Geri çekildi', 'Onay talebi geri çekildi; doküman taslağa döndü.')}>Talebi Geri Çek</Button>}
            {can.decide && <Button size="sm" variant="success" onClick={() => setDialog('approve')}>Onayla ve Yayımla</Button>}
            {can.decide && <Button size="sm" variant="danger" onClick={() => setDialog('reject')}>Reddet</Button>}
            {can.archive && <Button size="sm" variant="ghost" onClick={() => setDialog('archive')}>Arşivle</Button>}
            {can.restore && <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => documentsApi.restore(id), 'Arşivden çıkarıldı', 'Doküman taslak olarak yeniden düzenlenebilir.')}>Arşivden Çıkar</Button>}
            {can.delete && <Button size="sm" variant="ghost" onClick={() => setDialog('delete')}>Sil</Button>}
        </div>
    );

    return (
        <PageShell>
            <PageHeader
                title={doc.title}
                breadcrumbs={[{ label: 'Doküman Yönetimi' }, { label: 'Doküman Deposu', href: '/documents' }, { label: doc.code }]}
                badge={<div className="flex gap-1.5">
                    <StatusBadge variant={DOC_STATUS_VARIANT[doc.status]}>{DOC_STATUS_LABEL[doc.status]}</StatusBadge>
                    <StatusBadge variant={CLASS_VARIANT[doc.classification]}>{doc.classificationLabel}</StatusBadge>
                </div>}
                description={`${doc.code} · ${DOC_TYPE_LABEL[doc.docType]} · Sahip: ${personName(doc.owner)}`}
                actions={actions}
            />

            <StatusBanners doc={doc} />

            <Tabs
                tabs={[
                    { key: 'general', label: 'Genel' },
                    { key: 'versions', label: 'Sürümler', count: doc.versions.length },
                    { key: 'content', label: 'Görüntüle' },
                    { key: 'access', label: 'Erişim', count: doc.access.length },
                    { key: 'history', label: 'Geçmiş' },
                ]}
                activeTab={tab}
                onChange={(k) => setTab(k as Tab)}
            />

            <div className="mt-4">
                {tab === 'general' && <GeneralTab doc={doc} />}
                {tab === 'versions' && <VersionsTab doc={doc} onDownload={download} onRescan={(v) => run(() => documentsApi.rescan(id, v.id), 'Tarama kuyruğa alındı', `v${v.versionNo} yeniden taranacak.`)} onCompare={compareWithPrevious} onView={(v) => { setViewVersionId(v.id); setTab('content'); }} />}
                {tab === 'content' && <ContentTab doc={doc} versionId={viewVersionId ?? doc.currentVersion?.id ?? ''} onVersion={setViewVersionId} onDownload={can.download ? download : undefined} />}
                {tab === 'access' && <AccessTab doc={doc} busy={busy}
                    onGrant={(body) => run(() => documentsApi.grantAccess(id, body), 'Paylaşıldı', 'Erişim eklendi.')}
                    onRevoke={(gid) => run(() => documentsApi.revokeAccess(id, gid), 'Kaldırıldı', 'Erişim kaldırıldı.')} />}
                {tab === 'history' && <HistoryTab id={id} refreshKey={historyKey} />}
            </div>

            {dialog === 'submit' && <SubmitDialog id={id} busy={busy} onClose={() => setDialog(null)} onSubmit={(note) => run(() => documentsApi.submit(id, note), 'Onaya gönderildi', 'Onaycılar Talepler & Onaylar ekranında görecek.')} />}
            {dialog === 'approve' && <NoteDialog title="Onayla ve Yayımla" description={`v${cv?.versionNo} yayımlanır ve yetkili tüm kullanıcılara görünür hale gelir.`} label="Not (isteğe bağlı)" required={false} confirm="Onayla ve Yayımla" busy={busy}
                onClose={() => setDialog(null)} onConfirm={(note) => run(() => documentsApi.approve(id, note), 'Yayımlandı', `${doc.code} yayımlandı.`)} />}
            {dialog === 'reject' && <NoteDialog title="Yayın Talebini Reddet" description="Gerekçe gönderene iletilir; doküman taslağa döner." label="Ret gerekçesi *" required confirm="Reddet" danger busy={busy}
                onClose={() => setDialog(null)} onConfirm={(reason) => run(() => documentsApi.reject(id, reason), 'Reddedildi', 'Gerekçe gönderene iletildi.')} />}
            {dialog === 'archive' && <NoteDialog title="Dokümanı Arşivle" description="Arşivlenen doküman yürürlükten kalkmış sayılır; geçmişi ve dosyaları korunur." label="Arşivleme gerekçesi *" required confirm="Arşivle" busy={busy}
                onClose={() => setDialog(null)} onConfirm={(reason) => run(() => documentsApi.archive(id, reason), 'Arşivlendi', `${doc.code} arşive alındı.`)} />}
            {dialog === 'delete' && <NoteDialog title="Dokümanı Sil" description="Doküman listelerden kaldırılır (geri alınabilir silme); dosyalar ve denetim izi saklanır." label="Silme gerekçesi *" required confirm="Sil" danger busy={busy}
                onClose={() => setDialog(null)} onConfirm={(reason) => run(() => documentsApi.remove(id, reason), 'Silindi', `${doc.code} silindi.`, () => router.push('/documents'))} />}
            {dialog === 'version' && meta && <NewVersionDialog id={id} doc={doc} meta={meta} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); setHistoryKey(k => k + 1); }} />}
            {dialog === 'edit' && meta && <EditDialog doc={doc} meta={meta} busy={busy} onClose={() => setDialog(null)}
                onSave={(body) => run(() => documentsApi.update(id, body), 'Kaydedildi', 'Doküman bilgileri güncellendi.')} />}
        </PageShell>
    );
}

function StatusBanners({ doc }: { doc: DocDetail }) {
    const cv = doc.currentVersion;
    const box = (tone: string, children: React.ReactNode, key: string) => <div key={key} role="status" className={`mb-3 rounded-xl border px-4 py-3 text-sm ${tone}`}>{children}</div>;
    const out: React.ReactNode[] = [];
    if (cv?.scanStatus === 'PENDING') out.push(box('border-blue-200 bg-blue-50 text-blue-800', <>Güncel sürüm (v{cv.versionNo}) virüs taramasını bekliyor; tamamlanana kadar karantinada tutulur ve indirilemez. Sayfa kendiliğinden yenilenir.</>, 'scan'));
    if (cv?.scanStatus === 'INFECTED') out.push(box('border-red-200 bg-red-50 text-red-800', <><strong>Zararlı içerik bulundu</strong> ({cv.scanDetail}). Dosya karantinada; indirilemez ve kullanılamaz. Temiz bir sürüm yükleyin.</>, 'inf'));
    if (cv?.scanStatus === 'ERROR') out.push(box('border-amber-200 bg-amber-50 text-amber-800', <>Virüs taraması tamamlanamadı{cv.scanDetail ? ` (${cv.scanDetail})` : ''}. Dosya temiz sayılmaz; ayar yetkilisi yeniden tarama başlatabilir.</>, 'err'));
    if (cv?.scanStatus === 'CLEAN' && cv.extractStatus === 'UNSUPPORTED') out.push(box('border-slate-200 bg-slate-50 text-slate-700', <>Dosyadan metin çıkarılamadı (taranmış görüntü olabilir; OCR bu kurulumda yok). Arama ve karşılaştırma bu sürümde kullanılamaz.</>, 'ext'));
    if (doc.status === 'IN_REVIEW') out.push(box('border-blue-200 bg-blue-50 text-blue-800', <><strong>Yayın onayında.</strong> {personName(doc.submittedBy)} tarafından {fmt(doc.submittedAt)} tarihinde gönderildi.{doc.submitNote ? <> Not: “{doc.submitNote}”</> : null}</>, 'rev'));
    if (doc.status === 'DRAFT' && doc.rejectionReason) out.push(box('border-red-200 bg-red-50 text-red-800', <><strong>Yayın talebi reddedildi</strong> — {personName(doc.rejectedBy)}, {fmt(doc.rejectedAt)}: “{doc.rejectionReason}”</>, 'rej'));
    if (doc.status === 'ARCHIVED') out.push(box('border-amber-200 bg-amber-50 text-amber-800', <><strong>Arşivde</strong> — {personName(doc.archivedBy)}, {fmt(doc.archivedAt)}{doc.archiveReason ? <>: “{doc.archiveReason}”</> : null}</>, 'arc'));
    if (doc.status === 'DRAFT' && doc.publishedVersionNo) out.push(box('border-slate-200 bg-slate-50 text-slate-700', <>Bu dokümanın v{doc.publishedVersionNo} sürümü {fmtDay(doc.publishedAt)} tarihinde yayımlanmıştı; yeni sürüm yüklendiği için yeniden onay gerekir.</>, 'repub'));
    return <>{out}</>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return <div><dt className="text-xs font-semibold text-slate-500">{label}</dt><dd className="mt-0.5 text-sm text-slate-800 break-words">{children}</dd></div>;
}

function GeneralTab({ doc }: { doc: DocDetail }) {
    return (
        <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5">
                <dl className="grid grid-cols-2 gap-4">
                    <Field label="Kod">{doc.code}</Field>
                    <Field label="Tür">{DOC_TYPE_LABEL[doc.docType]}</Field>
                    <Field label="Kategori">{doc.category || '—'}</Field>
                    <Field label="Gizlilik">{doc.classificationLabel}</Field>
                    <Field label="Sahip">{personName(doc.owner)}</Field>
                    <Field label="Direktörlük">{doc.directorate?.name ?? '—'}</Field>
                    <Field label="Yürürlük tarihi">{fmtDay(doc.effectiveDate)}</Field>
                    <Field label="Gözden geçirme tarihi">{fmtDay(doc.reviewDate)}</Field>
                    <Field label="Oluşturan">{personName(doc.createdBy)} · {fmt(doc.createdAt)}</Field>
                    <Field label="Son güncelleme">{fmt(doc.updatedAt)}</Field>
                    <div className="col-span-2"><Field label="Etiketler">{doc.tags?.length ? doc.tags.join(', ') : '—'}</Field></div>
                    <div className="col-span-2"><Field label="Açıklama"><span className="whitespace-pre-wrap">{doc.description || '—'}</span></Field></div>
                </dl>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-800 mb-3">Yayın Bilgisi</h3>
                <dl className="space-y-3">
                    <Field label="Yayımlanan sürüm">{doc.publishedVersionNo ? `v${doc.publishedVersionNo}` : '—'}</Field>
                    <Field label="Onaylayan">{doc.approvedBy ? `${personName(doc.approvedBy)} · ${fmt(doc.approvedAt)}` : '—'}</Field>
                    <Field label="Güncel sürüm">{doc.currentVersion ? `v${doc.currentVersion.versionNo} · ${doc.currentVersion.fileName}` : '—'}</Field>
                    <Field label="Metin">{doc.currentVersion ? `${EXTRACT_LABEL[doc.currentVersion.extractStatus]}${doc.currentVersion.charCount ? ` · ${doc.currentVersion.charCount.toLocaleString('tr-TR')} karakter` : ''}${doc.currentVersion.pageCount ? ` · ${doc.currentVersion.pageCount} sayfa` : ''}` : '—'}</Field>
                </dl>
            </div>
        </div>
    );
}

function VersionsTab({ doc, onDownload, onRescan, onCompare, onView }: { doc: DocDetail; onDownload: (v: DocVersion) => void; onRescan: (v: DocVersion) => void; onCompare?: (prev: DocVersion, v: DocVersion) => void; onView: (v: DocVersion) => void }) {
    const comparable = (x?: DocVersion) => !!x && x.scanStatus === 'CLEAN' && x.extractStatus === 'DONE';
    return (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr>
                    <th className="px-3 py-2 text-left">Sürüm</th><th className="px-3 py-2 text-left">Dosya</th><th className="px-3 py-2 text-left">Boyut</th>
                    <th className="px-3 py-2 text-left">Tarama</th><th className="px-3 py-2 text-left">Metin</th><th className="px-3 py-2 text-left">Yükleyen</th>
                    <th className="px-3 py-2 text-left">Not</th><th className="px-3 py-2" />
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                    {doc.versions.map((v, i) => (
                        <tr key={v.id}>
                            <td className="px-3 py-2 font-semibold">v{v.versionNo}{v.id === doc.currentVersion?.id && <span className="ml-1 text-[10px] font-normal text-blue-600">güncel</span>}{doc.publishedVersionNo === v.versionNo && <span className="ml-1 text-[10px] font-normal text-emerald-600">yayımlanan</span>}</td>
                            <td className="px-3 py-2"><div className="max-w-[220px] truncate" title={v.fileName}>{v.fileName}</div><div className="font-mono text-[10px] text-slate-400" title="SHA-256">{v.sha256.slice(0, 16)}…</div></td>
                            <td className="px-3 py-2 text-xs">{fmtBytes(v.sizeBytes)}</td>
                            <td className="px-3 py-2"><StatusBadge size="sm" variant={SCAN_VARIANT[v.scanStatus]}>{v.scanLabel}</StatusBadge></td>
                            <td className="px-3 py-2 text-xs">{EXTRACT_LABEL[v.extractStatus]}</td>
                            <td className="px-3 py-2 text-xs">{personName(v.uploadedBy)}<div className="text-slate-400">{fmt(v.createdAt)}</div></td>
                            <td className="px-3 py-2 text-xs max-w-[200px] truncate" title={v.changeNote ?? ''}>{v.changeNote || '—'}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                                {onCompare && comparable(v) && comparable(doc.versions[i + 1]) && <Button size="sm" variant="ghost" onClick={() => onCompare(doc.versions[i + 1], v)}>v{doc.versions[i + 1].versionNo} ile karşılaştır</Button>}
                                {v.usable && <Button size="sm" variant="ghost" onClick={() => onView(v)}>Görüntüle</Button>}
                                {doc.can.download && v.usable && <Button size="sm" variant="outline" onClick={() => onDownload(v)}>İndir</Button>}
                                {doc.can.rescan && (v.scanStatus === 'ERROR' || v.scanStatus === 'PENDING') && <Button size="sm" variant="ghost" onClick={() => onRescan(v)}>Yeniden Tara</Button>}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function ContentTab({ doc, versionId, onVersion, onDownload }: { doc: DocDetail; versionId: string; onVersion: (id: string) => void; onDownload?: (v: DocVersion) => void }) {
    const [mode, setMode] = useState<'document' | 'text'>('document');
    const [content, setContent] = useState<DocContent | null>(null);
    const [loading, setLoading] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const v = doc.versions.find(x => x.id === versionId);
    const status = v ? `${v.scanStatus}/${v.extractStatus}` : '';
    useEffect(() => {
        if (!versionId || mode !== 'text') return;
        setLoading(true); setErr(null);
        documentsApi.content(doc.id, versionId).then(setContent).catch(e => setErr(e instanceof Error ? e.message : 'İçerik yüklenemedi')).finally(() => setLoading(false));
    }, [doc.id, versionId, status, mode]);

    if (!v) return <p className="text-sm text-slate-600">Bu dokümanda henüz sürüm yok.</p>;
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
                <div className="w-72"><Select label="Sürüm" options={doc.versions.map(x => ({ value: x.id, label: `v${x.versionNo} — ${x.fileName}` }))} value={versionId} onChange={e => onVersion(e.target.value)} /></div>
                <div role="tablist" aria-label="Görünüm" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
                    {([['document', 'Belge görünümü'], ['text', 'Metin bölümleri']] as const).map(([k, label]) => (
                        <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                            className={`rounded-md px-3 py-1.5 ${mode === k ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>
                    ))}
                </div>
                {onDownload && v.usable && <Button size="sm" variant="outline" onClick={() => onDownload(v)}>İndir</Button>}
            </div>
            {mode === 'document' ? (
                !v.usable
                    ? <p className="text-sm text-slate-600">{v.scanStatus === 'INFECTED' ? 'Bu sürüm zararlı içerik nedeniyle karantinada; görüntülenemez.' : v.scanStatus === 'CLEAN' ? 'Sürüm hazırlanıyor…' : 'Bu sürüm virüs taramasından temiz geçmeden görüntülenemez.'}</p>
                    : <DocumentViewer key={v.id} docId={doc.id} versionId={v.id} onDownload={onDownload ? () => onDownload(v) : undefined} onTextView={() => setMode('text')} />
            ) : (
                <>
                {loading && <LoadingState compact message="İçerik yükleniyor…" />}
                {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
                {content && !loading && (
                content.scanStatus !== 'CLEAN' ? <p className="text-sm text-slate-600">Bu sürüm virüs taramasından temiz geçmediği için içeriği gösterilmez.</p>
                    : content.extractStatus === 'PENDING' ? <p className="text-sm text-slate-600">Metin çıkarılıyor…</p>
                        : !content.chunks.length ? <p className="text-sm text-slate-600">{content.extractError || 'Bu sürümden metin çıkarılamadı.'}</p>
                            : (
                                <div className="space-y-2">
                                    <p className="text-xs text-slate-500">{content.chunks.length} bölüm · metin sistem tarafından çıkarılmıştır, biçimlendirme gösterilmez.</p>
                                    {content.chunks.map(c => (
                                        <section key={c.seq} className="rounded-lg border border-slate-200 bg-white p-3">
                                            <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                                                <span className="font-semibold text-slate-700">{c.sectionPath || c.heading || `Bölüm ${c.seq + 1}`}</span>
                                                {c.page ? <span>· s. {c.page}</span> : null}
                                            </div>
                                            <p className="whitespace-pre-wrap text-sm text-slate-800">{c.text}</p>
                                        </section>
                                    ))}
                                </div>
                            )
            )}
                </>
            )}
        </div>
    );
}

function AccessTab({ doc, busy, onGrant, onRevoke }: { doc: DocDetail; busy: boolean; onGrant: (b: { userId?: string; directorateId?: string; canEdit?: boolean }) => void; onRevoke: (id: string) => void }) {
    const [kind, setKind] = useState<'user' | 'directorate'>('user');
    const [target, setTarget] = useState('');
    const [canEdit, setCanEdit] = useState(false);
    const [users, setUsers] = useState<UserOption[]>([]);
    const [dirs, setDirs] = useState<DirectorateOption[]>([]);
    useEffect(() => {
        if (!doc.can.manageAccess) return;
        api.getUserChoices().then(setUsers).catch(() => setUsers([]));
        api.getDirectorates({ isActive: 'true' }).then(setDirs).catch(() => setDirs([]));
    }, [doc.can.manageAccess]);

    return (
        <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-800">Kimler görebilir?</h3>
                <ul className="mt-2 space-y-1 text-sm text-slate-600 list-disc pl-5">
                    <li>Sahip ({personName(doc.owner)}) ve oluşturan</li>
                    {doc.directorate && <li>{doc.directorate.name} direktörlüğü üyeleri</li>}
                    <li>Kurum geneli doküman kapsamı olan yetkililer</li>
                    {doc.status === 'PUBLISHED' && (doc.classification === 'PUBLIC' || doc.classification === 'INTERNAL') && <li>Yayımlandığı için doküman görüntüleme yetkisi olan herkes</li>}
                    <li>Aşağıda paylaşılan kişi ve direktörlükler</li>
                </ul>
                <p className="mt-2 text-xs text-slate-500">Her durumda kullanıcının “{doc.classificationLabel}” sınıfını görme yetkisi olmalıdır.</p>
                <h3 className="mt-5 text-sm font-semibold text-slate-800">Paylaşımlar</h3>
                {doc.access.length === 0 ? <p className="mt-2 text-sm text-slate-500">Ek paylaşım yok.</p> : (
                    <ul className="mt-2 divide-y divide-slate-100">
                        {doc.access.map(g => (
                            <li key={g.id} className="flex items-center justify-between py-2 text-sm">
                                <span>{g.user ? personName(g.user) : g.directorate?.name} <span className="text-xs text-slate-500">· {g.user ? 'Kişi' : 'Direktörlük'} · {g.canEdit ? 'Düzenleyebilir' : 'Görüntüleyebilir'}</span></span>
                                {doc.can.manageAccess && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRevoke(g.id)}>Kaldır</Button>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            {doc.can.manageAccess && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-800">Paylaş</h3>
                    <Select label="Kime" options={[{ value: 'user', label: 'Kişi' }, { value: 'directorate', label: 'Direktörlük' }]} value={kind} onChange={e => { setKind(e.target.value as 'user' | 'directorate'); setTarget(''); }} />
                    <Select label={kind === 'user' ? 'Kişi' : 'Direktörlük'} placeholder="Seçin"
                        options={kind === 'user' ? users.map(u => ({ value: u.id, label: `${u.firstName} ${u.lastName}`.trim() })) : dirs.map(d => ({ value: d.id, label: d.name }))}
                        value={target} onChange={e => setTarget(e.target.value)} />
                    <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={canEdit} onChange={e => setCanEdit(e.target.checked)} /> Düzenleyebilir (yeni sürüm yükleme, bilgi değiştirme)</label>
                    <Button size="sm" variant="primary" disabled={!target || busy} onClick={() => { onGrant(kind === 'user' ? { userId: target, canEdit } : { directorateId: target, canEdit }); setTarget(''); setCanEdit(false); }}>Paylaş</Button>
                </div>
            )}
        </div>
    );
}

function HistoryTab({ id, refreshKey }: { id: string; refreshKey: number }) {
    const [items, setItems] = useState<DocHistoryEntry[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        documentsApi.history(id).then(setItems).catch(e => setErr(e instanceof Error ? e.message : 'Geçmiş yüklenemedi'));
    }, [id, refreshKey]);
    if (err) return <p role="alert" className="text-sm text-red-600">{err}</p>;
    if (!items) return <LoadingState compact message="Geçmiş yükleniyor…" />;
    if (!items.length) return <p className="text-sm text-slate-500">Kayıt yok.</p>;
    return (
        <ol className="relative border-l border-slate-200 pl-5 space-y-4">
            {items.map(h => (
                <li key={h.id}>
                    <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-white bg-slate-400" />
                    <div className="text-sm font-medium text-slate-800">{ACTION_LABEL[h.action] ?? h.action}{h.versionNo ? <span className="ml-1 text-xs font-normal text-slate-500">(v{h.versionNo})</span> : null}</div>
                    <div className="text-xs text-slate-500">{fmt(h.at)} · {h.actorType === 'SYSTEM' ? 'Sistem' : h.user?.name ?? '—'}</div>
                    {h.details && (
                        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                            {Object.entries(h.details).filter(([k, v]) => !HIDDEN_DETAIL.has(k) && v !== null && v !== undefined && v !== '').map(([k, v]) => (
                                <div key={k} className="contents"><dt className="text-slate-500">{DETAIL_LABEL[k] ?? k}</dt><dd className="text-slate-700 break-words">{h.before && k in h.before ? <>{showVal(h.before[k], k)} → </> : null}{showVal(v, k)}</dd></div>
                            ))}
                            {Object.keys(h.details).some(k => k === 'ownerId') && h.action !== 'DOCUMENT_CREATE' ? <div className="contents"><dt className="text-slate-500">Sahip</dt><dd className="text-slate-700">değişti</dd></div> : null}
                            {Object.keys(h.details).some(k => k === 'directorateId') && h.action !== 'DOCUMENT_CREATE' ? <div className="contents"><dt className="text-slate-500">Direktörlük</dt><dd className="text-slate-700">değişti</dd></div> : null}
                        </dl>
                    )}
                </li>
            ))}
        </ol>
    );
}

function SubmitDialog({ id, busy, onClose, onSubmit }: { id: string; busy: boolean; onClose: () => void; onSubmit: (note: string) => void }) {
    const [note, setNote] = useState('');
    const [approvers, setApprovers] = useState<{ id: string; name: string }[] | null>(null);
    useEffect(() => { documentsApi.approvers(id).then(setApprovers).catch(() => setApprovers([])); }, [id]);
    return (
        <Modal open onClose={() => !busy && onClose()} size="md" title="Yayın Onayına Gönder"
            description="Onaycılardan biri dokümanı yayımlar veya gerekçeyle reddeder. Gönderen ve güncel sürümü yükleyen karar veremez (görev ayrılığı)."
            footer={<div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Vazgeç</Button><Button variant="primary" size="sm" loading={busy} disabled={approvers !== null && approvers.length === 0} onClick={() => onSubmit(note)}>Gönder</Button></div>}>
            <div className="space-y-3">
                <div>
                    <div className="text-xs font-semibold text-slate-600 mb-1">Karar verebilecek kişiler</div>
                    {approvers === null ? <LoadingState compact /> : approvers.length === 0
                        ? <p className="text-sm text-red-600">Uygun onaycı yok (görev ayrılığı/gizlilik sınıfı). Yöneticinize başvurun.</p>
                        : <p className="text-sm text-slate-700">{approvers.map(a => a.name).join(', ')}</p>}
                </div>
                <Textarea label="Not (isteğe bağlı)" rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
            </div>
        </Modal>
    );
}

function NoteDialog({ title, description, label, required, confirm, danger, busy, onClose, onConfirm }: {
    title: string; description: string; label: string; required: boolean; confirm: string; danger?: boolean; busy: boolean; onClose: () => void; onConfirm: (text: string) => void;
}) {
    const [text, setText] = useState('');
    const tooShort = required && text.trim().length < 5;
    return (
        <Modal open onClose={() => !busy && onClose()} size="md" title={title} description={description}
            footer={<div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Vazgeç</Button><Button variant={danger ? 'danger' : 'primary'} size="sm" loading={busy} disabled={tooShort} onClick={() => onConfirm(text.trim())}>{confirm}</Button></div>}>
            <Textarea label={label} rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)} hint={required ? 'En az 5 karakter' : undefined} />
        </Modal>
    );
}

function NewVersionDialog({ id, doc, meta, onClose, onDone }: { id: string; doc: DocDetail; meta: DocMeta; onClose: () => void; onDone: () => void }) {
    const { success, error: showError, info } = useToast();
    const [file, setFile] = useState<File | null>(null);
    const [note, setNote] = useState('');
    const [progress, setProgress] = useState<number | null>(null);
    const [err, setErr] = useState('');
    const abortRef = useRef<(() => void) | null>(null);
    const busy = progress !== null;
    const submit = async () => {
        if (!file) return;
        if (file.size > meta.maxFileMb * 1024 * 1024) { setErr(`Dosya ${meta.maxFileMb} MB sınırını aşıyor.`); return; }
        const form = new FormData();
        form.append('file', file);
        if (note.trim()) form.append('changeNote', note.trim());
        setProgress(0); setErr('');
        const up = documentsApi.addVersion(id, form, setProgress);
        abortRef.current = up.abort;
        try {
            const res = await up.promise;
            success('Sürüm yüklendi', 'Dosya karantinada; tarama tamamlanınca kullanılabilir olacak.');
            if (res.duplicates?.length) info('Aynı içerik zaten var', res.duplicates.map(d => d.code).join(', '));
            onDone();
        } catch (e) {
            const m = e instanceof Error ? e.message : 'Yükleme başarısız';
            setErr(m); showError('Yüklenemedi', m);
        } finally { setProgress(null); abortRef.current = null; }
    };
    return (
        <Modal open onClose={() => (busy ? abortRef.current?.() : onClose())} size="md" title="Yeni Sürüm Yükle"
            description={doc.status === 'PUBLISHED' || doc.status === 'IN_REVIEW' ? 'Yeni sürüm yüklenince doküman taslağa döner ve yeniden yayın onayı gerekir.' : `En fazla ${meta.maxFileMb} MB.`}
            footer={<div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => (busy ? abortRef.current?.() : onClose())}>{busy ? 'İptal Et' : 'Vazgeç'}</Button><Button variant="primary" size="sm" loading={busy} disabled={!file} onClick={submit}>Yükle</Button></div>}>
            <div className="space-y-3">
                <input aria-label="Dosya" type="file" accept={ACCEPT_EXTENSIONS} disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium" />
                <Input label="Değişiklik notu" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} disabled={busy} />
                {busy && <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-blue-600" style={{ width: `${progress}%` }} /></div>}
                {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
            </div>
        </Modal>
    );
}

function EditDialog({ doc, meta, busy, onClose, onSave }: { doc: DocDetail; meta: DocMeta; busy: boolean; onClose: () => void; onSave: (b: Record<string, unknown>) => void }) {
    const [title, setTitle] = useState(doc.title);
    const [description, setDescription] = useState(doc.description ?? '');
    const [docType, setDocType] = useState<DocType>(doc.docType);
    const [category, setCategory] = useState(doc.category ?? '');
    const [tags, setTags] = useState((doc.tags ?? []).join(', '));
    const [classification, setClassification] = useState<DocClassification>(doc.classification);
    const [ownerId, setOwnerId] = useState(doc.ownerId);
    const [directorateId, setDirectorateId] = useState(doc.directorateId ?? '');
    const [effectiveDate, setEffectiveDate] = useState(doc.effectiveDate?.slice(0, 10) ?? '');
    const [reviewDate, setReviewDate] = useState(doc.reviewDate?.slice(0, 10) ?? '');
    const [users, setUsers] = useState<UserOption[]>([]);
    const [dirs, setDirs] = useState<DirectorateOption[]>([]);
    useEffect(() => {
        api.getUserChoices().then(setUsers).catch(() => setUsers([]));
        api.getDirectorates({ isActive: 'true' }).then(setDirs).catch(() => setDirs([]));
    }, []);
    const classOptions = useMemo(() => {
        const opts = meta.classifications.map(c => ({ value: c.value, label: c.label }));
        return opts.some(o => o.value === doc.classification) ? opts : [{ value: doc.classification, label: doc.classificationLabel }, ...opts];
    }, [meta, doc]);
    const ownerOptions = useMemo(() => {
        const opts = users.map(u => ({ value: u.id, label: `${u.firstName} ${u.lastName}`.trim() }));
        return doc.owner && !opts.some(o => o.value === doc.ownerId) ? [{ value: doc.ownerId, label: personName(doc.owner) }, ...opts] : opts;
    }, [users, doc]);
    const save = () => {
        const body: Record<string, unknown> = {};
        if (title.trim() !== doc.title) body.title = title.trim();
        if (description.trim() !== (doc.description ?? '')) body.description = description.trim() || null;
        if (docType !== doc.docType) body.docType = docType;
        if (category.trim() !== (doc.category ?? '')) body.category = category.trim() || null;
        const t = tags.split(',').map(x => x.trim()).filter(Boolean);
        if (t.join('|') !== (doc.tags ?? []).join('|')) body.tags = t;
        if (classification !== doc.classification) body.classification = classification;
        if (ownerId !== doc.ownerId) body.ownerId = ownerId;
        if (directorateId !== (doc.directorateId ?? '')) body.directorateId = directorateId || null;
        if (effectiveDate !== (doc.effectiveDate?.slice(0, 10) ?? '')) body.effectiveDate = effectiveDate || null;
        if (reviewDate !== (doc.reviewDate?.slice(0, 10) ?? '')) body.reviewDate = reviewDate || null;
        if (!Object.keys(body).length) { onClose(); return; }
        onSave(body);
    };
    return (
        <Modal open onClose={() => !busy && onClose()} size="lg" title="Doküman Bilgilerini Düzenle"
            footer={<div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Vazgeç</Button><Button variant="primary" size="sm" loading={busy} disabled={title.trim().length < 3} onClick={save}>Kaydet</Button></div>}>
            <div className="space-y-3">
                <Input label="Başlık *" value={title} onChange={e => setTitle(e.target.value)} maxLength={300} />
                <div className="grid grid-cols-2 gap-3">
                    <Select label="Tür" options={TYPE_OPTIONS} value={docType} onChange={e => setDocType(e.target.value as DocType)} />
                    <Select label="Gizlilik sınıfı" options={classOptions} value={classification} onChange={e => setClassification(e.target.value as DocClassification)}
                        hint={classification !== doc.classification ? 'Sınıf değişikliği denetim izine ayrıca kaydedilir.' : undefined} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Select label="Sahip" options={ownerOptions} value={ownerId} onChange={e => setOwnerId(e.target.value)} />
                    <Select label="Direktörlük" placeholder="—" options={dirs.map(d => ({ value: d.id, label: d.name }))} value={directorateId} onChange={e => setDirectorateId(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Input label="Kategori" value={category} onChange={e => setCategory(e.target.value)} maxLength={120} />
                    <Input label="Etiketler" hint="Virgülle ayırın" value={tags} onChange={e => setTags(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Input label="Yürürlük tarihi" type="date" value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} />
                    <Input label="Gözden geçirme tarihi" type="date" value={reviewDate} onChange={e => setReviewDate(e.target.value)} />
                </div>
                <Textarea label="Açıklama" rows={3} value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} />
                <p className="text-xs text-slate-500">Başlık ve dosya dışı bilgiler değiştirilebilir; dosya için “Yeni Sürüm” kullanın. <Link href="/documents" className="underline">Depoya dön</Link></p>
            </div>
        </Modal>
    );
}
