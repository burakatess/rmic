/** Doküman Yönetimi API'si — yetki ve durum kararları backend'de; arayüz `can` bayraklarını yalnız gösterim için kullanır. */
import api from './api';

export type DocClassification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'SECRET';
export type DocStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';
export type DocType = 'POLICY' | 'PROCEDURE' | 'REGULATION' | 'STANDARD' | 'CONTRACT' | 'GUIDELINE' | 'REPORT' | 'OTHER';
export type ScanStatus = 'PENDING' | 'CLEAN' | 'INFECTED' | 'ERROR';
export type ExtractStatus = 'PENDING' | 'DONE' | 'FAILED' | 'UNSUPPORTED';

export interface PersonRef { id: string; firstName: string; lastName: string }

export interface DocVersion {
    id: string; versionNo: number; fileName: string; extension: string; mimeType: string; sizeBytes: number; sha256: string;
    scanStatus: ScanStatus; scanDetail: string | null; scannedAt: string | null; scanLabel: string; usable: boolean;
    extractStatus: ExtractStatus; extractError: string | null; pageCount: number | null; charCount: number | null;
    changeNote: string | null; createdAt: string; uploadedBy: PersonRef | null;
}

export interface DocListItem {
    id: string; code: string; title: string; description: string | null; docType: DocType; category: string | null; tags: string[];
    classification: DocClassification; classificationLabel: string; status: DocStatus;
    owner: PersonRef | null; directorate: { id: string; name: string } | null;
    effectiveDate: string | null; reviewDate: string | null; createdAt: string; updatedAt: string;
    currentVersion: DocVersion | null; _count?: { versions: number };
}

export interface DocCan {
    edit: boolean; download: boolean; addVersion: boolean; submit: boolean; withdraw: boolean; decide: boolean;
    archive: boolean; restore: boolean; delete: boolean; manageAccess: boolean; rescan: boolean;
}

export interface DocAccessGrant { id: string; canEdit: boolean; user: PersonRef | null; directorate: { id: string; name: string } | null }

export interface DocDetail extends DocListItem {
    ownerId: string; directorateId: string | null; createdBy: PersonRef | null;
    submittedBy: PersonRef | null; submittedAt: string | null; submitNote: string | null;
    approvedBy: PersonRef | null; approvedAt: string | null; publishedAt: string | null; publishedVersionNo: number | null;
    rejectedBy: PersonRef | null; rejectedAt: string | null; rejectionReason: string | null;
    archivedBy: PersonRef | null; archivedAt: string | null; archiveReason: string | null;
    versions: DocVersion[]; access: DocAccessGrant[];
    can: DocCan; duplicates?: { id: string; code: string; title: string }[];
}

export interface DocMeta {
    classifications: { value: DocClassification; label: string }[];
    maxFileMb: number; storageDriver: string;
    scanner: { configured: boolean; reachable: boolean; version: string | null };
}

export interface DocChunk { seq: number; sectionPath: string | null; heading: string | null; page: number | null; text: string }
export interface DocContent { id: string; versionNo: number; scanStatus: ScanStatus; extractStatus: ExtractStatus; extractError: string | null; chunks: DocChunk[] }
/** Uygulama içi biçimli görünüm (backend `extraction/doc-preview.ts`). İçerik düz metindir; React metin düğümü olarak basılır. */
export interface PreviewRun { t: string; b?: true; i?: true; u?: true; s?: true }
export interface PreviewPara { type: 'p'; runs: PreviewRun[]; heading?: number; list?: { level: number; ordered: boolean }; align?: 'center' | 'right' | 'justify' }
export interface PreviewCell { paras: PreviewPara[]; colSpan?: number }
export interface PreviewTable { type: 'table'; rows: PreviewCell[][] }
export type PreviewBlock = PreviewPara | PreviewTable;
export interface PreviewSheet { name: string; hidden?: true; rows: string[][]; rowNumbers: number[]; truncatedRows: boolean; truncatedCols: boolean }
export type DocPreview =
    | { kind: 'pdf'; pageCount: number | null }
    | { kind: 'docx'; blocks: PreviewBlock[]; truncated: boolean }
    | { kind: 'sheet'; sheets: PreviewSheet[]; truncated: boolean }
    | { kind: 'slides'; slides: { no: number; title: string | null; lines: string[] }[] }
    | { kind: 'text'; format: 'txt' | 'md'; blocks: { text: string; heading?: number; list?: boolean }[]; truncated: boolean };
export interface DocPreviewResponse { versionId: string; versionNo: number; fileName: string; canOpenOriginal: boolean; preview: DocPreview }
export interface DocHistoryEntry { id: string; action: string; at: string; actorType: string; user: { id: string; name: string } | null; versionNo: number | null; details: Record<string, unknown> | null; before: Record<string, unknown> | null }
export interface DocListQuery { q?: string; status?: DocStatus; classification?: DocClassification; docType?: DocType; sort?: string; page?: number; pageSize?: number }

export const DOC_TYPE_LABEL: Record<DocType, string> = {
    POLICY: 'Politika', PROCEDURE: 'Prosedür', REGULATION: 'Mevzuat / Yönetmelik', STANDARD: 'Standart', CONTRACT: 'Sözleşme',
    GUIDELINE: 'Rehber / Talimat', REPORT: 'Rapor', OTHER: 'Diğer',
};
export const DOC_STATUS_LABEL: Record<DocStatus, string> = {
    DRAFT: 'Taslak', IN_REVIEW: 'Onayda', APPROVED: 'Onaylandı', PUBLISHED: 'Yayımlandı', ARCHIVED: 'Arşivde',
};
export const DOC_STATUS_VARIANT: Record<DocStatus, 'neutral' | 'info' | 'success' | 'warning'> = {
    DRAFT: 'neutral', IN_REVIEW: 'info', APPROVED: 'success', PUBLISHED: 'success', ARCHIVED: 'warning',
};
export const CLASS_VARIANT: Record<DocClassification, 'success' | 'info' | 'warning' | 'critical'> = {
    PUBLIC: 'success', INTERNAL: 'info', CONFIDENTIAL: 'warning', SECRET: 'critical',
};
export const SCAN_VARIANT: Record<ScanStatus, 'info' | 'success' | 'critical' | 'warning'> = {
    PENDING: 'info', CLEAN: 'success', INFECTED: 'critical', ERROR: 'warning',
};
export const EXTRACT_LABEL: Record<ExtractStatus, string> = {
    PENDING: 'Bekliyor', DONE: 'Çıkarıldı', FAILED: 'Başarısız', UNSUPPORTED: 'Metin bulunamadı',
};
export const ACCEPT_EXTENSIONS = '.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv';

export const personName = (p?: PersonRef | null) => (p ? `${p.firstName} ${p.lastName}`.trim() : '—');
export const fmtBytes = (n?: number | null) => {
    if (!n && n !== 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

const qs = (q: Record<string, unknown>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
    const s = u.toString();
    return s ? `?${s}` : '';
};

export const documentsApi = {
    list: (q: DocListQuery = {}) => api.request<{ total: number; page: number; pageSize: number; data: DocListItem[]; searchedFullText: boolean }>(`/documents${qs(q as Record<string, unknown>)}`),
    meta: () => api.request<DocMeta>('/documents/meta'),
    get: (id: string) => api.request<DocDetail>(`/documents/${id}`),
    create: (form: FormData, onProgress?: (p: number) => void) => api.uploadMultipart<DocDetail>('/documents', form, onProgress),
    addVersion: (id: string, form: FormData, onProgress?: (p: number) => void) => api.uploadMultipart<DocDetail>(`/documents/${id}/versions`, form, onProgress),
    update: (id: string, body: Record<string, unknown>) => api.request<DocDetail>(`/documents/${id}`, { method: 'PATCH', body }),
    remove: (id: string, reason: string) => api.request<{ deleted: boolean }>(`/documents/${id}`, { method: 'DELETE', body: { reason } }),
    rescan: (id: string, versionId: string) => api.request<unknown>(`/documents/${id}/versions/${versionId}/rescan`, { method: 'POST', body: {} }),
    download: (id: string, versionId: string) => api.downloadBlob(`/documents/${id}/versions/${versionId}/download`),
    submit: (id: string, note?: string) => api.request<DocDetail>(`/documents/${id}/submit`, { method: 'POST', body: note?.trim() ? { note: note.trim() } : {} }),
    withdraw: (id: string) => api.request<DocDetail>(`/documents/${id}/withdraw`, { method: 'POST', body: {} }),
    approve: (id: string, note?: string) => api.request<DocDetail>(`/documents/${id}/approve`, { method: 'POST', body: note?.trim() ? { note: note.trim() } : {} }),
    reject: (id: string, reason: string) => api.request<DocDetail>(`/documents/${id}/reject`, { method: 'POST', body: { reason } }),
    archive: (id: string, reason: string) => api.request<DocDetail>(`/documents/${id}/archive`, { method: 'POST', body: { reason } }),
    restore: (id: string) => api.request<DocDetail>(`/documents/${id}/restore`, { method: 'POST', body: {} }),
    approvers: (id: string) => api.request<{ id: string; name: string }[]>(`/documents/${id}/approvers`),
    grantAccess: (id: string, body: { userId?: string; directorateId?: string; canEdit?: boolean }) => api.request<DocDetail>(`/documents/${id}/access`, { method: 'POST', body }),
    revokeAccess: (id: string, accessId: string) => api.request<DocDetail>(`/documents/${id}/access/${accessId}`, { method: 'DELETE' }),
    content: (id: string, versionId: string) => api.request<DocContent>(`/documents/${id}/versions/${versionId}/content`),
    preview: (id: string, versionId: string) => api.request<DocPreviewResponse>(`/documents/${id}/versions/${versionId}/preview`),
    /** PDF baytları (indirme izni). Tür sunucu başlığından değil, burada sabitlenir. */
    previewPdf: async (id: string, versionId: string) => {
        const { blob } = await api.downloadBlob(`/documents/${id}/versions/${versionId}/preview/file`);
        return new Blob([blob], { type: 'application/pdf' });
    },
    history: (id: string) => api.request<DocHistoryEntry[]>(`/documents/${id}/history`),
};

/** Tarayıcıda indirmeyi başlatır (blob URL hemen serbest bırakılır). */
export async function saveDownload(id: string, v: DocVersion) {
    const { blob, fileName } = await documentsApi.download(id, v.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || v.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Karşılaştırma (Aşama 3) ----------

export type CompareStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
export type ChangeKind = 'UNCHANGED' | 'ADDED' | 'REMOVED' | 'MODIFIED' | 'MOVED';
export type ChangeReview = 'OPEN' | 'CONFIRMED' | 'DISMISSED';
export type ChangeSignal = 'DEADLINE_CHANGE' | 'DATE_CHANGE' | 'NUMBER_CHANGE' | 'OBLIGATION_CHANGE' | 'RENUMBERED';

export interface TempUpload {
    id: string; fileName: string; extension: string; sizeBytes: number; sha256: string; classification: DocClassification; classificationLabel: string;
    scanStatus: ScanStatus; scanDetail: string | null; extractStatus: ExtractStatus; extractError: string | null; pageCount: number | null; charCount: number | null;
    expiresAt: string; createdAt: string; ready: boolean; failed: boolean;
}

export interface CompareSummary {
    unchanged: number; added: number; removed: number; modified: number; moved: number;
    sourceSections: number; targetSections: number; similarity: number; signals: Partial<Record<ChangeSignal, number>>;
}

interface SideVersionRef { id: string; versionNo: number; documentId: string; document: { id: string; code: string; title: string } }

export interface ComparisonHeader {
    id: string; code: string; mode: string; status: CompareStatus; statusLabel: string; error: string | null;
    sourceLabel: string; targetLabel: string; classification: DocClassification; classificationLabel: string;
    summary: CompareSummary | null; contentPurgedAt: string | null; createdAt: string; finishedAt: string | null;
    sourceVersion: SideVersionRef | null; targetVersion: SideVersionRef | null;
    sourceTemp: { id: string; fileName: string; expiresAt: string } | null; targetTemp: { id: string; fileName: string; expiresAt: string } | null;
}

export interface DiffOp { op: 'eq' | 'del' | 'ins'; text: string }
export interface SignalDetail { [k: string]: { removed: string[]; added: string[] } | undefined }

export interface ComparisonChange {
    id: string; seq: number; kind: ChangeKind;
    sourcePath: string | null; sourceHeading: string | null; sourceText: string | null;
    targetPath: string | null; targetHeading: string | null; targetText: string | null;
    similarity: number | null; ops: DiffOp[] | null; signals: ChangeSignal[]; signalDetail: SignalDetail | null;
    review: ChangeReview; reviewNote: string | null; reviewedAt: string | null; reviewedBy: PersonRef | null;
    aiSeverity: AiSeverity | null; aiCategory: string | null; aiExplanation: string | null; aiQuote: string | null; aiQuoteVerified: boolean | null;
}

export type AiSeverity = 'LOW' | 'MEDIUM' | 'HIGH';
export interface AiRun {
    id: string; status: CompareStatus; model: string | null; external: boolean; sentChanges: number; skippedChanges: number; sentChars: number;
    maskedCounts: Record<string, number> | null; tokensIn: number | null; tokensOut: number | null; rejected: number; summary: string | null;
    error: string | null; createdAt: string; finishedAt: string | null; createdBy: PersonRef | null;
}
export interface AiStatus { allowed: boolean; reason: string | null; external: boolean; model: string | null; latestRun: AiRun | null }
export const AI_SEVERITY_LABEL: Record<AiSeverity, string> = { HIGH: 'Yüksek önem', MEDIUM: 'Orta önem', LOW: 'Düşük önem' };
export const AI_SEVERITY_VARIANT: Record<AiSeverity, 'critical' | 'warning' | 'neutral'> = { HIGH: 'critical', MEDIUM: 'warning', LOW: 'neutral' };
export const AI_CATEGORY_LABEL: Record<string, string> = {
    OBLIGATION: 'Yükümlülük', DEADLINE: 'Süre', SCOPE: 'Kapsam', RESPONSIBILITY: 'Sorumluluk', THRESHOLD: 'Eşik/limit',
    DEFINITION: 'Tanım', PROCESS: 'Süreç', EDITORIAL: 'Biçim/ifade', OTHER: 'Diğer',
};
export const PII_LABEL: Record<string, string> = { TCKN: 'TCKN', IBAN: 'IBAN', KART: 'kart no', EPOSTA: 'e-posta', TELEFON: 'telefon' };

export interface ComparisonDetail extends ComparisonHeader { changes: ComparisonChange[] }

export type CompareSide = { versionId: string } | { tempUploadId: string };

export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = {
    UNCHANGED: 'Değişmedi', ADDED: 'Eklendi', REMOVED: 'Silindi', MODIFIED: 'Değişti', MOVED: 'Yeri değişti',
};
export const CHANGE_KIND_VARIANT: Record<ChangeKind, 'neutral' | 'success' | 'critical' | 'warning' | 'info'> = {
    UNCHANGED: 'neutral', ADDED: 'success', REMOVED: 'critical', MODIFIED: 'warning', MOVED: 'info',
};
export const SIGNAL_LABEL: Record<ChangeSignal, string> = {
    DEADLINE_CHANGE: 'Süre değişikliği', DATE_CHANGE: 'Tarih değişikliği', NUMBER_CHANGE: 'Oran/tutar değişikliği',
    OBLIGATION_CHANGE: 'Yükümlülük ifadesi değişikliği', RENUMBERED: 'Yeniden numaralandı',
};
export const SIGNAL_DETAIL_KEY: Partial<Record<ChangeSignal, string>> = {
    DEADLINE_CHANGE: 'deadlines', DATE_CHANGE: 'dates', NUMBER_CHANGE: 'numbers', OBLIGATION_CHANGE: 'obligations',
};
export const COMPARE_STATUS_VARIANT: Record<CompareStatus, 'info' | 'success' | 'critical' | 'warning'> = {
    QUEUED: 'info', RUNNING: 'info', DONE: 'success', FAILED: 'critical',
};
export const REVIEW_LABEL: Record<ChangeReview, string> = { OPEN: 'Değerlendirilmedi', CONFIRMED: 'Önemli', DISMISSED: 'Önemsiz' };

export const comparisonsApi = {
    uploadTemp: (form: FormData, onProgress?: (p: number) => void) => api.uploadMultipart<TempUpload>('/document-temp-uploads', form, onProgress),
    temps: () => api.request<TempUpload[]>('/document-temp-uploads'),
    temp: (id: string) => api.request<TempUpload>(`/document-temp-uploads/${id}`),
    removeTemp: (id: string) => api.request<{ deleted: boolean }>(`/document-temp-uploads/${id}`, { method: 'DELETE' }),
    create: (source: CompareSide, target: CompareSide) => api.request<ComparisonDetail>('/document-comparisons', { method: 'POST', body: { source, target } }),
    list: (page = 1, pageSize = 20) => api.request<{ total: number; page: number; pageSize: number; data: ComparisonHeader[] }>(`/document-comparisons${qs({ page, pageSize })}`),
    get: (id: string) => api.request<ComparisonDetail>(`/document-comparisons/${id}`),
    review: (id: string, changeId: string, review: ChangeReview, note?: string) =>
        api.request<Pick<ComparisonChange, 'id' | 'review' | 'reviewNote' | 'reviewedAt' | 'reviewedBy'>>(`/document-comparisons/${id}/changes/${changeId}`, { method: 'PATCH', body: note?.trim() ? { review, note: note.trim() } : { review } }),
    remove: (id: string) => api.request<{ deleted: boolean }>(`/document-comparisons/${id}`, { method: 'DELETE' }),
    aiStatus: (id: string) => api.request<AiStatus>(`/document-comparisons/${id}/ai`),
    aiRequest: (id: string) => api.request<AiRun>(`/document-comparisons/${id}/ai`, { method: 'POST', body: {} }),
    report: (id: string, format: ReportFormat) => api.downloadBlob(`/document-comparisons/${id}/report${qs({ format })}`),
    reportHistory: (id: string) => api.request<ReportHistoryEntry[]>(`/document-comparisons/${id}/reports`),
};

export type ReportFormat = 'pdf' | 'docx' | 'xlsx' | 'html';
export const REPORT_FORMAT_LABEL: Record<ReportFormat, string> = { pdf: 'PDF', docx: 'Word (DOCX)', xlsx: 'Excel (XLSX)', html: 'HTML' };
export interface ReportHistoryEntry {
    id: string; createdAt: string; format: ReportFormat; formatLabel: string; fileName: string | null;
    bytes: number | null; sha256: string | null; changes: number | null; includesAi: boolean; user: string | null;
}

/** Blob'u tarayıcıda indirir (blob URL hemen serbest bırakılır). */
export function saveBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
