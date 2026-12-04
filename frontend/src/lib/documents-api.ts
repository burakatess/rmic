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
