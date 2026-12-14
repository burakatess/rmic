'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { DeletionApproversNote } from '@/components/workflow/DeletionApproversNote';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import {
    DetailShell, DetailHeader, DetailSection, Tabs, Timeline,
    StatusBadge, Button, LoadingState, EmptyState, FileUpload, Modal, Textarea,
} from '@/components/ui';
import type { TimelineItem, TimelineVariant, AttachmentMeta, UploadedAttachmentMeta } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { PermissionGate, useAuth } from '@/components/auth';
import { classifyLoadError, type LoadError } from '@/lib/load-error';
import AddActionModal from '@/components/modals/AddActionModal';
import { FindingFollowUpModal } from '@/components/modals/FindingFollowUpModal';
import { RiskLinksPanel } from '@/components/risks/RiskLinksPanel';
import { ActionDescription } from '@/components/actions/ActionDescription';
import { RecordCard, Field, FieldGrid, type RecordTone } from '@/components/ui';
import { WorkflowBar } from '@/components/workflow/WorkflowBar';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Attachment { id: string; fileName?: string; originalName: string; displayName?: string | null; description?: string | null; mimeType: string; sizeBytes: number; createdAt: string }
interface LinkedRisk { id: string; riskId: string; name: string; description?: string | null; status: string; residualRiskScore?: number; inherentRiskScore?: number; owner?: { firstName: string; lastName: string } }
interface LinkedControl { id: string; controlId: string; name: string; directorate?: string; frequency?: string; status?: string; effectivenessStatus?: string }
interface Action {
    id: string; actionId: string; description: string; status: string; dueDate: string; completedAt?: string | null;
    owner?: { id: string; firstName: string; lastName: string };
    responsibleDepartment?: string | null; notes?: string | null;
    attachments?: Attachment[];
    capabilities?: ActionCapabilities;
    // Maker-checker
    approvalState?: 'TASLAK' | 'ONAY_BEKLIYOR' | 'ONAYLANDI' | 'REDDEDILDI';
    firstControllerId?: string | null; secondControllerId?: string | null;
    firstController?: Person | null; secondController?: Person | null;
    rejectionReason?: string | null; revertReason?: string | null; revertedAt?: string | null;
    deletionRequestedAt?: string | null; deletionRequestedById?: string | null; deletionReason?: string | null; deletionRejectionReason?: string | null; deletedAt?: string | null;
}
interface Person { id: string; firstName: string; lastName: string }
// Backend (finding-capabilities.ts) hesaplar; arayüz kuralı yeniden türetmez.
interface ActionCapabilities {
    canEdit: boolean; canComplete: boolean; canExtend: boolean; canManageAttachments: boolean;
    canSubmit?: boolean; canApprove?: boolean; canRevert?: boolean; canRequestDelete?: boolean; canDecideDelete?: boolean;
}
interface FindingCapabilities {
    canEditFinding: boolean; canAdvanceWorkflow: boolean; canApproveWorkflow: boolean; canCreateAction: boolean;
    canAddStatusNote: boolean; canManageAttachments: boolean; canLinkRisk: boolean; canViewHistory: boolean;
}
const NO_FINDING_CAPS: FindingCapabilities = {
    canEditFinding: false, canAdvanceWorkflow: false, canApproveWorkflow: false, canCreateAction: false,
    canAddStatusNote: false, canManageAttachments: false, canLinkRisk: false, canViewHistory: false,
};
const NO_ACTION_CAPS: ActionCapabilities = { canEdit: false, canComplete: false, canExtend: false, canManageAttachments: false };
interface FollowUp {
    id: string; followUpId: string; status: string; actionId?: string | null;
    assigneeId?: string | null; secondControllerId?: string | null; secondController?: Person | null; evaluatedAt?: string | null; approvalStatus?: string | null; evaluatorId?: string | null;
    result?: string | null; resolutionOutcome?: string | null; newFollowUpDate?: string | null;
    explanation?: string | null; rejectionReason?: string | null; birimCevabi?: string | null; currentStatusDetail?: string | null;
    internalControlAssessment?: string | null; targetResolutionDate?: string | null;
    testDate?: string | null; plannedDate?: string | null; notes?: string | null;
    newActionRequired?: boolean; attachments?: Attachment[];
    revertReason?: string | null; revertedAt?: string | null;
    deletionRequestedAt?: string | null; deletionReason?: string | null; deletionRejectionReason?: string | null; deletedAt?: string | null;
    createdAt: string; updatedAt?: string;
    deletionRequestedById?: string | null;
}
interface StatusLog { id: string; entryDate: string; text: string; authorName?: string | null }
interface AuditEntry {
    id: string; entryDate: string; evaluator?: string | null; operation?: string | null;
    changeType?: string | null; explanation?: string | null; fieldName?: string | null;
    oldValue?: any; newValue?: any; workflowStatus?: string | null;
    previousWorkflowStatus?: string | null; resolutionStatus?: string | null; result?: string | null; userId?: string | null;
}
interface Finding {
    timingStatus?: string;
    id: string; findingId: string; findingType: string | null; description: string; summary: string | null;
    gmy: string | null; relatedDepartment: string | null; iletisimKisisi: string | null;
    responsiblePerson: string | null; assigneeId: string | null;
    firstController?: Person | null; secondController?: Person | null;
    severity: string; status: string; workflowStatus: string; resolutionStatus: string;
    internalControlAssessment: string | null; currentStatusDetail: string | null;
    birimCevabi: string | null; recommendation: string | null;
    testDate: string | null; targetResolutionDate: string | null; closedDate: string | null;
    risk: LinkedRisk | null; control: LinkedControl | null; linkedRisks: LinkedRisk[];
    actions: Action[]; followUps: FollowUp[]; attachments: Attachment[]; statusLogs: StatusLog[];
    _count: { actions: number; followUps: number; linkedRisks: number; attachments: number };
    capabilities?: FindingCapabilities;
    controlTest?: { id: string; testNo: string; periodLabel?: string | null; plannedDate?: string | null } | null;
    referencingTests?: Array<{ id: string; testNo: string; periodLabel?: string | null; plannedDate?: string | null; status: string; referenceReason?: string | null }>;
    testLinks?: Array<{ id: string; linkedAt: string; controlTest: { id: string; testNo: string; periodLabel?: string | null; status: string; control: { id: string; controlId: string; name: string } } }>;
    currentStatusSummary: {
        status: string; workflowStatus: string; resolutionStatus: string; systemSummary: string;
        latestApproved: null | { id: string; followUpId: string; result?: string | null; evaluatedAt?: string | null; approvedAt?: string | null; explanation?: string | null; evaluatorName?: string | null; approverName?: string | null };
        pending: null | { id: string; followUpId: string; evaluatedAt?: string | null };
        actionCounts: { open: number; closed: number; total: number };
        nextFollowUpDate?: string | null;
    } | null; // PARTIAL erişimde (yalnız kendi aksiyonu) backend özet göndermez
    accessLevel?: 'PARTIAL';
    createdAt: string; updatedAt: string;
    deletionRequestedAt?: string | null; deletedAt?: string | null; closureNote?: string | null; closureReturnReason?: string | null;
}

// ─── Config ───────────────────────────────────────────────────────────────────

type BV = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'success' | 'warning' | 'neutral' | 'primary';

// Aksiyon onay durumu (maker-checker)
const approvalStateConfig: Record<string, { label: string; variant: BV }> = {
    TASLAK: { label: 'Taslak', variant: 'neutral' },
    ONAY_BEKLIYOR: { label: '2. kontrolcü onayında', variant: 'warning' },
    ONAYLANDI: { label: 'Onaylandı', variant: 'success' },
    REDDEDILDI: { label: 'Reddedildi', variant: 'critical' },
};
const personName = (p?: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}` : '—');
function ReasonBox({ tone, title, text }: { tone: 'red' | 'amber' | 'slate'; title: string; text: string }) {
    const cls = tone === 'red' ? 'border-red-200 bg-red-50 text-red-800' : tone === 'amber' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700';
    return (
        <div className={`rounded-lg border p-2.5 ${cls}`}>
            <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">{title}</p>
            <p className="mt-0.5 text-sm whitespace-pre-wrap">{text}</p>
        </div>
    );
}

const findingTypeConfig: Record<string, { label: string; variant: BV }> = {
    BT: { label: 'Bilgi Teknolojileri', variant: 'primary' },
    IB: { label: 'İş Birimleri', variant: 'info' },
};

const severityConfig: Record<string, { label: string; sublabel: string; variant: BV }> = {
    CRITICAL: { label: 'KZ', sublabel: 'Kontrol Zayıflığı', variant: 'critical' },
    HIGH:     { label: 'KD', sublabel: 'Kayda Değer Kontrol Eksikliği', variant: 'high' },
    MEDIUM:   { label: 'ÖK', sublabel: 'Önemli Kontrol Eksikliği', variant: 'medium' },
    LOW:      { label: 'Düşük', sublabel: 'Düşük Önem', variant: 'low' },
};

const resolutionConfig: Record<string, { label: string; variant: BV }> = {
    DEVAM_EDIYOR:          { label: 'Devam Ediyor',         variant: 'info' },
    KISMEN_KAPATILDI:      { label: 'Kısmen Kapatıldı',     variant: 'warning' },
    KAPANISA_HAZIR:        { label: 'Kapanışa Hazır',       variant: 'success' },
    KAPATILDI:             { label: 'Kapatıldı',            variant: 'success' },
    ERTELENDI:             { label: 'Ertelendi',            variant: 'neutral' },
    YENI_AKSIYON_GEREKLI:  { label: 'Yeni Aksiyon Gerekli', variant: 'high' },
};

const workflowConfig: Record<string, { label: string; variant: BV }> = {
    TASLAK:                        { label: 'Taslak',                variant: 'neutral' },
    MUTABAKATA_GONDERILDI:         { label: 'Mutabakata Gönderildi', variant: 'warning' },
    IC_KONTROL_ONAYINA_GONDERILDI: { label: 'İKS Onayında',          variant: 'warning' },
    MUTABAKAT_YAPILDI:             { label: 'Mutabakat Yapıldı',     variant: 'success' },
    IPTAL:                         { label: 'İptal',                 variant: 'neutral' },
};

const actionStatusConfig: Record<string, { label: string; variant: BV }> = {
    BEKLIYOR:     { label: 'Bekliyor',     variant: 'neutral' },
    DEVAM_EDIYOR: { label: 'Devam Ediyor', variant: 'warning' },
    TAMAMLANDI:   { label: 'Tamamlandı',   variant: 'info' },
    YETERSIZ:     { label: 'Yetersiz',     variant: 'high' },
    KAPATILDI:    { label: 'Kapatıldı',    variant: 'success' },
    IPTAL:        { label: 'İptal',        variant: 'neutral' },
};

const followUpStatusConfig: Record<string, { label: string; variant: BV }> = {
    BEKLIYOR:     { label: 'Bekliyor',     variant: 'neutral' },
    DEVAM_EDIYOR: { label: 'Devam Ediyor', variant: 'warning' },
    TAMAMLANDI:   { label: 'Tamamlandı',   variant: 'info' },
    ONAYLANDI:    { label: 'Onaylandı',    variant: 'success' },
    // Silinen / onay geri alınan aksiyonun iptal edilen takibi ham kodla ("IPTAL") görünüyordu.
    IPTAL:        { label: 'İptal',        variant: 'neutral' },
};

const operationLabels: Record<string, { label: string; variant: TimelineVariant }> = {
    FINDING_CREATED:     { label: 'Bulgu Oluşturuldu',         variant: 'success' },
    FINDING_UPDATED:     { label: 'Bulgu Güncellendi',         variant: 'info' },
    STATUS_CHANGED:      { label: 'Durum Değişti',             variant: 'info' },
    ACTION_ADDED:        { label: 'Aksiyon Eklendi',           variant: 'info' },
    ACTION_UPDATED:      { label: 'Aksiyon Güncellendi',       variant: 'info' },
    ACTION_CLOSED:       { label: 'Aksiyon Kapatıldı',         variant: 'success' },
    FOLLOWUP_OPENED:     { label: 'Takip Açıldı',              variant: 'info' },
    FOLLOWUP_COMPLETED:  { label: 'Takip Sonuçlandırıldı',     variant: 'success' },
    TEST_DATE_CHANGED:   { label: 'Test Tarihi Değişti',       variant: 'info' },
    TARGET_DATE_CHANGED: { label: 'Hedef Tarih Değişti',       variant: 'info' },
    FILE_UPLOADED:       { label: 'Dosya Yüklendi',            variant: 'info' },
    FILE_DELETED:        { label: 'Dosya Silindi',             variant: 'critical' },
    FINDING_CLOSED:      { label: 'Bulgu Kapatıldı',           variant: 'success' },
    FINDING_REOPENED:    { label: 'Bulgu Yeniden Açıldı',      variant: 'warning' },
    WORKFLOW_CHANGE:     { label: 'Akış Değişikliği',          variant: 'info' },
    RESOLUTION_CHANGED:  { label: 'Çözüm Durumu Güncellendi',  variant: 'info' },
    ACTION_CREATED:      { label: 'Aksiyon Oluşturuldu',       variant: 'info' },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmt = (d?: string | null) => {
    if (!d) return '—';
    const date = new Date(d);
    return isNaN(date.getTime()) ? '—' : date.toLocaleDateString('tr-TR');
};

const fmtDatetime = (d?: string | null) => {
    if (!d) return '—';
    const date = new Date(d);
    return isNaN(date.getTime()) ? '—' : date.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const getDaysLeft = (d: string | null) => {
    if (!d) return null;
    return Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);
};

const toAttachmentMeta = (a: Attachment): AttachmentMeta => ({
    id: a.id,
    fileName: a.fileName || '',
    originalName: a.originalName,
    displayName: a.displayName,
    description: a.description,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
});

// ─── Sub-components ───────────────────────────────────────────────────────────

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
    return (
        <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">{label}</p>
            <div className="text-sm text-slate-800">{value || <span className="text-slate-300 italic">—</span>}</div>
        </div>
    );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

type Tab = 'detay' | 'aksiyonlar' | 'takip' | 'riskler' | 'ekler' | 'tarihce';
const TAB_KEYS: Tab[] = ['detay', 'aksiyonlar', 'takip', 'riskler', 'ekler', 'tarihce'];

export default function FindingDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { success, error: showError } = useToast();
    const { user } = useAuth();
    // Silme kararı yönetici rolündedir; talep eden kendi talebine karar veremez (backend aynı kuralı uygular).
    const canDecideDeletion = (rec: { deletionRequestedById?: string | null }) =>
        ['SYSTEM_ADMIN', 'RISK_CONTROL_MANAGER'].includes(user?.role?.name ?? '') && rec.deletionRequestedById !== user?.id;

    const [finding, setFinding] = useState<Finding | null>(null);
    const [auditTrail, setAuditTrail] = useState<AuditEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<LoadError | null>(null);
    const [historyFailed, setHistoryFailed] = useState(false);
    const loadedRef = useRef(false);
    const [activeTab, setActiveTab] = useState<Tab>('detay');

    const [addActionOpen, setAddActionOpen] = useState(false);
    const [editAction, setEditAction] = useState<any | null>(null);
    const [followUpOpen, setFollowUpOpen] = useState(false);
    const [selectedFollowUp, setSelectedFollowUp] = useState<FollowUp | null>(null);
    const handledFollowUpLink = useRef<string | null>(null);

    // Workflow dialog
    const [workflowAction, setWorkflowAction] = useState<string | null>(null);
    const [workflowInput, setWorkflowInput] = useState('');
    const [workflowLoading, setWorkflowLoading] = useState(false);

    // Gerekçe isteyen işlemler (ret, onayı geri alma, silme talebi/reddi)
    // optional: not isteğe bağlı (geri çekme); info: pencerede gösterilecek bilgi (ör. kimin onayına gideceği).
    const [reasonDialog, setReasonDialog] = useState<{ title: string; label: string; confirm: string; danger?: boolean; optional?: boolean; info?: React.ReactNode; onSubmit: (reason: string) => Promise<void> } | null>(null);
    const [reasonText, setReasonText] = useState('');
    const [reasonBusy, setReasonBusy] = useState(false);
    const askReason = (cfg: NonNullable<typeof reasonDialog>) => { setReasonText(''); setReasonDialog(cfg); };
    const runOp = async (fn: () => Promise<unknown>, okTitle: string, okText: string) => {
        try { await fn(); success(okTitle, okText); load(); }
        catch (err) { showError('İşlem yapılamadı', err instanceof Error ? err.message : 'İşlem başarısız'); throw err; }
    };

    // Status log inline add
    const [logText, setLogText] = useState('');
    const [logSaving, setLogSaving] = useState(false);

    // ?tab= deep-link (örn. /findings/:id?tab=takip)
    useEffect(() => {
        const t = searchParams.get('tab');
        if (t && TAB_KEYS.includes(t as Tab)) setActiveTab(t as Tab);
    }, [searchParams]);

    const load = useCallback(async () => {
        setLoading(true);
        let f: Finding;
        try {
            f = await (api.getFinding(id) as Promise<Finding>);
        } catch (e) {
            // Yeniden yüklemede (ör. işlem sonrası) hata: mevcut kayıt korunur, yalnız bildirilir.
            const le = classifyLoadError(e, 'Bulgu');
            if (!loadedRef.current) setLoadError(le);
            showError(le.title, le.description);
            setLoading(false);
            return;
        }
        setFinding(f);
        loadedRef.current = true;
        setLoadError(null);
        setLoading(false);
        // Geçmiş yardımcı istektir: alınamaması bulgu görünümünü düşürmez ama "boş" gibi de gösterilmez.
        if (!(f.capabilities ?? NO_FINDING_CAPS).canViewHistory) {
            setAuditTrail([]); setHistoryFailed(false);
            return;
        }
        try {
            setAuditTrail(await (api.getFindingStatusHistory(id) as Promise<AuditEntry[]>));
            setHistoryFailed(false);
        } catch {
            setHistoryFailed(true);
        }
    }, [id]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        const followUpId = searchParams.get('followUpId');
        if (!finding || !followUpId || activeTab !== 'takip' || handledFollowUpLink.current === followUpId) return;
        handledFollowUpLink.current = followUpId;
        const followUp = finding.followUps.find(item => item.id === followUpId);
        if (!followUp) {
            showError('Takip bulunamadı', 'Bağlantıdaki takip kaydı bu bulguya ait değil, silinmiş veya erişiminiz dışında.');
            return;
        }
        setSelectedFollowUp(followUp);
        setFollowUpOpen(true);
        document.getElementById(`follow-up-${followUp.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [activeTab, finding, searchParams, showError]);

    const submitWorkflow = async () => {
        if (!finding || !workflowAction) return;
        setWorkflowLoading(true);
        try {
            if (workflowAction === 'mutabakata-gonder') await api.mutabakataGonder(finding.id);
            else if (workflowAction === 'ic-kontrol-onayina-gonder') await api.icKontrolOnayinaGonder(finding.id, { birimCevabi: workflowInput });
            else if (workflowAction === 'mutabakat-onayla') await api.mutabakatOnayla(finding.id, { internalControlAssessment: workflowInput });
            else if (workflowAction === 'mutabakat-geri-gonder') { if (!workflowInput.trim()) { showError('Zorunlu', 'Gerekçe yazın.'); return; } await api.mutabakatGeriGonder(finding.id, workflowInput); }
            else if (workflowAction === 'iptal-et') { if (!workflowInput.trim()) { showError('Zorunlu', 'İptal gerekçesi yazın.'); return; } await api.iptalEt(finding.id, workflowInput); }
            else if (workflowAction === 'kapat') { if (!workflowInput.trim()) { showError('Zorunlu', 'Kapanış gerekçesi yazın.'); return; } await api.closeFinding(finding.id, workflowInput); }
            else if (workflowAction === 'yeniden-ac') { if (!workflowInput.trim()) { showError('Zorunlu', 'Yeniden açma gerekçesi yazın.'); return; } await api.reopenFinding(finding.id, workflowInput); }
            success('Başarılı', 'İşlem tamamlandı.');
            setWorkflowAction(null); setWorkflowInput(''); load();
        } catch (err: any) { showError('Hata', err?.message || 'İşlem gerçekleştirilemedi.'); }
        finally { setWorkflowLoading(false); }
    };

    const approveFollowUp = async (fuId: string) => {
        if (!finding) return;
        try {
            const res = await api.updateFollowUp(finding.id, fuId, { status: 'ONAYLANDI' }) as { createdFollowUp?: { followUpId: string } | null };
            success('Onaylandı', res?.createdFollowUp
                ? `Takip ertelendi. Yeni takip oluşturuldu: ${res.createdFollowUp.followUpId}`
                : 'Takip değerlendirmesi onaylandı. Yeterli sonuçta bağlı aksiyon kapatıldı.');
            load();
        } catch (err) {
            showError('Onaylanamadı', err instanceof Error ? err.message : 'İşlem başarısız');
        }
    };

    const rejectFollowUp = (fuId: string) => {
        if (!finding) return;
        askReason({
            title: 'Takip değerlendirmesini reddet', label: 'Ret gerekçesi', confirm: 'Reddet', danger: true,
            onSubmit: (reason) => runOp(() => api.updateFollowUp(finding.id, fuId, { approvalStatus: 'REDDEDILDI', explanation: reason }),
                'Revizyona gönderildi', 'Takip birinci kontrolcüye düzeltme için döndü.'),
        });
    };

    const addLog = async () => {
        if (!logText.trim() || !finding) return;
        setLogSaving(true);
        try {
            await api.appendStatusLog(finding.id, { text: logText });
            success('Eklendi', 'Durum notu kaydedildi.');
            setLogText(''); load();
        } catch { showError('Hata', 'Not eklenemedi.'); }
        finally { setLogSaving(false); }
    };

    // Attachment upload/remove — finding / action / followup (aynı API çağrıları)
    // Aksiyon sorumlusu (tam düzenleme yetkisi olmadan) yalnız tamamlandı bildirir — onaylı
    // kapanış değildir; bulgu kapanışı takip onayından geçer.
    const completeOwnAction = async (action: Action) => {
        try {
            await api.completeAction(action.id, (action.attachments || []).map(a => a.id));
            success('Bildirildi', `${action.actionId} tamamlandı olarak işaretlendi.`);
            load();
        } catch (e) {
            showError('İşlem yapılamadı', e instanceof Error ? e.message : 'Aksiyon güncellenemedi.');
        }
    };

    const uploadFindingAttachment = async (meta: UploadedAttachmentMeta) => {
        if (!finding) return;
        try {
            await api.addFindingAttachment(finding.id, meta);
            success('Eklendi', `${meta.originalName} dosya kaydı oluşturuldu.`);
            load();
        } catch { showError('Hata', `${meta.originalName} eklenemedi.`); }
    };

    const uploadActionAttachment = async (actionId: string, meta: UploadedAttachmentMeta) => {
        if (!finding) return;
        try {
            await api.addActionAttachment(finding.id, actionId, meta);
            success('Eklendi', `${meta.originalName} dosya kaydı oluşturuldu.`);
            load();
        } catch { showError('Hata', `${meta.originalName} eklenemedi.`); }
    };

    const uploadFollowUpAttachment = async (fuId: string, meta: UploadedAttachmentMeta) => {
        if (!finding) return;
        try {
            await api.addFollowUpAttachment(finding.id, fuId, meta);
            success('Eklendi', `${meta.originalName} dosya kaydı oluşturuldu.`);
            load();
        } catch { showError('Hata', `${meta.originalName} eklenemedi.`); }
    };

    const removeFindingAttachment = async (attId: string) => {
        if (!finding) return;
        try { await api.removeFindingAttachment(finding.id, attId); success('Silindi', ''); load(); }
        catch { showError('Hata', 'Dosya silinemedi.'); }
    };

    const removeActionAttachment = async (actionId: string, attId: string) => {
        if (!finding) return;
        try { await api.removeActionAttachment(finding.id, actionId, attId); success('Silindi', ''); load(); }
        catch { showError('Hata', 'Dosya silinemedi.'); }
    };

    const removeFollowUpAttachment = async (fuId: string, attId: string) => {
        if (!finding) return;
        try { await api.removeFollowUpAttachment(finding.id, fuId, attId); success('Silindi', ''); load(); }
        catch { showError('Hata', 'Dosya silinemedi.'); }
    };
    const updateFindingAttachment = async (attId: string, patch: { displayName?: string; description?: string }) => { if (!finding) return; await api.updateFindingAttachment(finding.id, attId, patch); await load(); };
    const updateActionAttachment = async (actionId: string, attId: string, patch: { displayName?: string; description?: string }) => { if (!finding) return; await api.updateActionAttachment(finding.id, actionId, attId, patch); await load(); };
    const updateFollowUpAttachment = async (fuId: string, attId: string, patch: { displayName?: string; description?: string }) => { if (!finding) return; await api.updateFollowUpAttachment(finding.id, fuId, attId, patch); await load(); };

    if (loading) {
        return (
            <DetailShell>
                <LoadingState message="Bulgu detayı yükleniyor..." />
            </DetailShell>
        );
    }

    if (!finding) {
        const le = loadError ?? classifyLoadError(null, 'Bulgu');
        return (
            <DetailShell>
                <EmptyState
                    title={le.title}
                    description={le.description}
                    actionLabel={le.retryable ? 'Tekrar Dene' : 'Bulgu Envanterine Dön'}
                    onAction={() => (le.retryable ? load() : router.push('/findings'))}
                />
            </DetailShell>
        );
    }

    // İşlem butonları yalnız backend'in döndürdüğü yetenek bayraklarına göre gösterilir
    // (rol + kayıt kapsamı + sahiplik + workflow durumu). Bayrak yoksa hiçbir işlem açılmaz.
    const caps = finding.capabilities ?? NO_FINDING_CAPS;
    const typeCfg = findingTypeConfig[finding.findingType || ''];
    const sevCfg = severityConfig[finding.severity] || { label: finding.severity, sublabel: '', variant: 'neutral' as BV };
    const resCfg = resolutionConfig[finding.resolutionStatus] || resolutionConfig['DEVAM_EDIYOR'];
    const wfCfg = workflowConfig[finding.workflowStatus] || workflowConfig['TASLAK'];
    const daysLeft = getDaysLeft(finding.targetResolutionDate);
    const isOverdue = finding.timingStatus === 'GECIKMIS'; // sunucu kararı (tek kaynak)
    const isApproaching = finding.timingStatus === 'YAKLASIYOR';

    const tabs = [
        { key: 'detay',      label: 'Bulgu Detayı' },
        { key: 'aksiyonlar', label: 'Aksiyonlar',        count: finding._count?.actions },
        { key: 'takip',      label: 'Takip Çalışmaları', count: finding._count?.followUps },
        { key: 'riskler',    label: 'İlişkili Riskler',  count: finding._count?.linkedRisks },
        { key: 'ekler',      label: 'Ekler',             count: finding._count?.attachments },
        { key: 'tarihce',    label: 'Tarihçe',           count: auditTrail.length },
    ];

    const timelineItems: TimelineItem[] = auditTrail.map(entry => {
        const op = entry.operation || entry.changeType;
        const opCfg = op ? operationLabels[op] : null;
        return {
            id: entry.id,
            title: opCfg?.label || op || 'İşlem',
            date: fmtDatetime(entry.entryDate),
            user: entry.evaluator || entry.userId || undefined,
            variant: opCfg?.variant || 'info',
            description: (
                <div className="space-y-1.5">
                    {entry.workflowStatus && (
                        <p>
                            {entry.previousWorkflowStatus && (
                                <span className="text-slate-400">{workflowConfig[entry.previousWorkflowStatus]?.label || entry.previousWorkflowStatus} → </span>
                            )}
                            <span className="font-semibold text-slate-700">{workflowConfig[entry.workflowStatus]?.label || entry.workflowStatus}</span>
                        </p>
                    )}
                    {(entry.resolutionStatus || entry.result) && (
                        <p className="flex items-center gap-1.5 flex-wrap">
                            {entry.resolutionStatus && (
                                <StatusBadge variant={resolutionConfig[entry.resolutionStatus]?.variant || 'neutral'} dot>
                                    {resolutionConfig[entry.resolutionStatus]?.label || entry.resolutionStatus}
                                </StatusBadge>
                            )}
                            {entry.result && (
                                <StatusBadge variant={entry.result === 'YETERLI' ? 'success' : 'critical'}>
                                    {entry.result === 'YETERLI' ? 'Yeterli' : 'Yetersiz'}
                                </StatusBadge>
                            )}
                        </p>
                    )}
                    {entry.explanation && <p className="leading-relaxed">{entry.explanation}</p>}
                    {entry.fieldName && (
                        <p className="text-[10px]">
                            <span className="font-semibold">{entry.fieldName}:</span>{' '}
                            {entry.oldValue != null && <span className="line-through text-red-400">{JSON.stringify(entry.oldValue)}</span>}{' '}
                            {entry.newValue != null && <span className="text-emerald-600 font-medium">→ {JSON.stringify(entry.newValue)}</span>}
                        </p>
                    )}
                </div>
            ),
        };
    });

    return (
        <DetailShell>

            {/* ── Header ─────────────────────────────────────────────────────── */}
            <DetailHeader
                sticky
                breadcrumbs={[
                    { label: 'Bulgu Yönetimi' },
                    { label: 'Bulgu Envanteri', href: '/findings' },
                    { label: finding.findingId },
                ]}
                entityId={finding.findingId}
                title={finding.summary || finding.description}
                badges={
                    <>
                        <StatusBadge variant={sevCfg.variant}>{sevCfg.label}</StatusBadge>
                        {typeCfg && <StatusBadge variant={typeCfg.variant}>{typeCfg.label}</StatusBadge>}
                        {/* Mutabakat bilgi alanıdır; bulgunun açık/kapalı aşaması iş akışı çubuğundadır. */}
                        <StatusBadge variant="neutral">Mutabakat: {wfCfg.label}</StatusBadge>
                        {finding.status === 'PENDING_REVIEW'
                            ? <StatusBadge variant="warning" dot>Kapanış değerlendirmesinde</StatusBadge>
                            : <StatusBadge variant={resCfg.variant} dot>{resCfg.label}</StatusBadge>}
                        {finding.deletedAt
                            ? <StatusBadge variant="neutral" dot>Silindi</StatusBadge>
                            : finding.deletionRequestedAt && <StatusBadge variant="critical" dot>Silme talebi onayda</StatusBadge>}
                        {isOverdue && <StatusBadge variant="critical" dot>{Math.max(1, Math.abs(daysLeft ?? 1))} gün gecikmiş</StatusBadge>}
                        {isApproaching && <StatusBadge variant="warning" dot>{daysLeft} gün kaldı</StatusBadge>}
                    </>
                }
                meta={
                    <>
                        {finding.relatedDepartment && <span>Direktörlük: {finding.relatedDepartment}</span>}
                        {finding.gmy && <span>GMY: {finding.gmy}</span>}
                        {finding.iletisimKisisi && <span>İletişim: {finding.iletisimKisisi}</span>}
                        {finding.targetResolutionDate && (
                            <span className={isOverdue ? 'text-red-500 font-semibold' : ''}>
                                Hedef: {fmt(finding.targetResolutionDate)}
                            </span>
                        )}
                    </>
                }
                actions={
                    <>
                        {caps.canEditFinding && <Link href={`/findings/${id}/edit`}>
                            <Button variant="secondary" size="sm"
                                icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>}
                            >
                                Düzenle
                            </Button>
                        </Link>}
                    </>
                }
            />

            {/* ── İş akışı (Jira tarzı) ─────────────────────────────────────────── */}
            <div className="mb-5"><WorkflowBar type="FINDING" id={finding.id} onChanged={() => load()} refreshKey={`${finding.status}:${finding.workflowStatus}`} /></div>

            {/* ── Tabs ───────────────────────────────────────────────────────── */}
            <Tabs
                tabs={tabs}
                activeTab={activeTab}
                onChange={(key) => setActiveTab(key as Tab)}
                className="mb-6"
            />

            {/* ── Content ────────────────────────────────────────────────────── */}
            <div className="space-y-5">

                {/* ═══════ DETAY TAB ═══════ */}
                {activeTab === 'detay' && (
                    <div className="space-y-5">
                        {/* Birim mutabakatı: bilgi kaydıdır — bulgunun açık/kapalı olmasını ve iş akışını etkilemez. */}
                        <DetailSection title="Birim mutabakatı (bilgi)">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <p className="text-sm text-slate-600">
                                    Mutabakat durumu: <b className="text-slate-900">{wfCfg.label}</b>
                                    <span className="block text-xs text-slate-500 mt-0.5">Birim cevabı ve iç kontrol değerlendirmesi kaydı. Onay mekanizması değildir; bulgu açık kalır ve kapanış değerlendirmesiyle kapanır.</span>
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                        {caps.canAdvanceWorkflow && finding.workflowStatus === 'TASLAK' && (
                            <Button variant="outline" size="sm" onClick={() => setWorkflowAction('mutabakata-gonder')}
                                icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>}
                            >
                                Mutabakata Gönder
                            </Button>
                        )}
                        {caps.canAdvanceWorkflow && finding.workflowStatus === 'MUTABAKATA_GONDERILDI' && (
                            <Button variant="outline" size="sm" onClick={() => setWorkflowAction('ic-kontrol-onayina-gonder')}
                                icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
                            >
                                İKS Onayına Gönder
                            </Button>
                        )}
                        {caps.canApproveWorkflow && finding.workflowStatus === 'IC_KONTROL_ONAYINA_GONDERILDI' && (
                            <>
                                <Button variant="outline" size="sm" onClick={() => setWorkflowAction('mutabakat-onayla')}
                                    icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>}
                                >
                                    Mutabakatı Onayla
                                </Button>
                                <Button variant="outline" size="sm" onClick={() => setWorkflowAction('mutabakat-geri-gonder')}
                                    icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" /></svg>}
                                >
                                    Birime Geri Gönder
                                </Button>
                            </>
                        )}
                                </div>
                            </div>
                        </DetailSection>
                        {/* Bulgu Metni / Özeti */}
                        <DetailSection title="Bulgu Özeti & Metni">
                            {finding.summary && (
                                <div className="mb-4">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Bulgu Özeti</p>
                                    <p className="text-base font-semibold text-slate-900 leading-snug">{finding.summary}</p>
                                </div>
                            )}
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Bulgu Metni</p>
                                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{finding.description}</p>
                            </div>
                            {finding.recommendation && (
                                <div className="mt-4 pt-4 border-t border-slate-100">
                                    <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest mb-1.5">Öneri / Düzeltici Faaliyet</p>
                                    <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{finding.recommendation}</p>
                                </div>
                            )}
                        </DetailSection>

                        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                            <div className="xl:col-span-2 space-y-5">
                                {/* Kimlik Bilgileri */}
                                <DetailSection title="Kimlik & Sınıflandırma">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 2xl:gap-x-8 gap-y-4">
                                        <InfoRow label="Bulgu No" value={<span className="font-mono font-bold text-blue-700">{finding.findingId}</span>} />
                                        <InfoRow label="Bulgu Türü" value={typeCfg ? <StatusBadge variant={typeCfg.variant}>{typeCfg.label}</StatusBadge> : finding.findingType} />
                                        <InfoRow label="Önem Derecesi" value={
                                            <span className="flex items-center gap-2">
                                                <StatusBadge variant={sevCfg.variant}>{sevCfg.label}</StatusBadge>
                                                <span className="text-xs text-slate-500">{sevCfg.sublabel}</span>
                                            </span>
                                        } />
                                        <InfoRow label="Çözüm Durumu" value={<StatusBadge variant={resCfg.variant} dot>{resCfg.label}</StatusBadge>} />
                                    </div>
                                </DetailSection>

                                {/* Sorumluluk */}
                                <DetailSection title="Sorumluluk & Organizasyon">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 2xl:gap-x-8 gap-y-4">
                                        <InfoRow label="İlgili Direktörlük" value={finding.relatedDepartment} />
                                        <InfoRow label="İlgili GMY" value={finding.gmy} />
                                        <InfoRow label="İletişim Kişisi" value={finding.iletisimKisisi} />
                                        <InfoRow label="Sorumlu Kişi" value={finding.responsiblePerson} />
                                        {finding.control && (
                                            <InfoRow label="İlgili Kontrol" value={
                                                <Link href={`/controls/${finding.control.id}`} className="font-mono text-emerald-700 hover:underline font-semibold">
                                                    {finding.control.controlId} — {finding.control.name}
                                                </Link>
                                            } />
                                        )}
                                    </div>
                                </DetailSection>

                                {/* Tarihler */}
                                <DetailSection title="Tarihler">
                                    <div className="grid grid-cols-2 2xl:grid-cols-3 gap-x-6 2xl:gap-x-8 gap-y-4">
                                        <InfoRow label="Bulgu Test Tarihi" value={fmt(finding.testDate)} />
                                        <InfoRow label="Hedef Tamamlanma" value={
                                            <span className={isOverdue ? 'text-red-600 font-semibold' : isApproaching ? 'text-amber-600 font-semibold' : ''}>
                                                {fmt(finding.targetResolutionDate)}
                                            </span>
                                        } />
                                        {finding.closedDate && <InfoRow label="Kapanma Tarihi" value={<span className="text-emerald-700 font-semibold">{fmt(finding.closedDate)}</span>} />}
                                        <InfoRow label="Kayıt Tarihi" value={fmt(finding.createdAt)} />
                                        <InfoRow label="Son Güncelleme" value={fmt(finding.updatedAt)} />
                                    </div>
                                </DetailSection>
                            </div>

                            <div className="space-y-5">
                                {/* Güncel Durum Log */}
                                <DetailSection title="Bulgunun Güncel Durumu">
                                    <div className="space-y-3">
                                        {finding.currentStatusSummary && (
                                        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <p className="text-sm font-semibold text-blue-950">{finding.currentStatusSummary.systemSummary}</p>
                                                <StatusBadge variant={resolutionConfig[finding.currentStatusSummary.resolutionStatus]?.variant || 'neutral'}>
                                                    {resolutionConfig[finding.currentStatusSummary.resolutionStatus]?.label || finding.currentStatusSummary.resolutionStatus}
                                                </StatusBadge>
                                            </div>
                                            <p className="text-xs text-blue-800">Aksiyonlar: {finding.currentStatusSummary.actionCounts.open} açık · {finding.currentStatusSummary.actionCounts.closed} kapalı</p>
                                            {finding.currentStatusSummary.latestApproved && (
                                                <div className="text-xs text-slate-700 bg-white/80 rounded-lg p-3 space-y-1">
                                                    <p><strong>Son onaylı takip:</strong> {finding.currentStatusSummary.latestApproved.followUpId} · değerlendirme {fmt(finding.currentStatusSummary.latestApproved.evaluatedAt)} · onay {fmt(finding.currentStatusSummary.latestApproved.approvedAt)}</p>
                                                    <p><strong>Değerlendiren:</strong> {finding.currentStatusSummary.latestApproved.evaluatorName || '—'} · <strong>Onaylayan:</strong> {finding.currentStatusSummary.latestApproved.approverName || '—'}</p>
                                                    {finding.currentStatusSummary.latestApproved.explanation && <p className="whitespace-pre-wrap"><strong>Sonuç açıklaması:</strong> {finding.currentStatusSummary.latestApproved.explanation}</p>}
                                                    <button type="button" className="text-blue-700 font-semibold hover:underline" onClick={() => {
                                                        setActiveTab('takip');
                                                        const followUp = finding.followUps.find(item => item.id === finding.currentStatusSummary?.latestApproved?.id);
                                                        if (followUp) { setSelectedFollowUp(followUp); setFollowUpOpen(true); }
                                                    }}>Takip çalışmasına git</button>
                                                </div>
                                            )}
                                            {finding.currentStatusSummary.pending && <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">Yeni takip değerlendirmesi tamamlandı; ikinci kontrolcü onayı bekleniyor ({finding.currentStatusSummary.pending.followUpId}).</p>}
                                            {finding.currentStatusSummary.nextFollowUpDate && <p className="text-xs text-blue-800"><strong>Sonraki takip:</strong> {fmt(finding.currentStatusSummary.nextFollowUpDate)}</p>}
                                        </div>
                                        )}
                                        {finding.currentStatusDetail && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-[10px] font-bold text-slate-500 uppercase">Manuel / geçmiş açıklama</p><p className="text-xs text-slate-700 whitespace-pre-wrap mt-1">{finding.currentStatusDetail}</p></div>}
                                        {finding.statusLogs.length === 0 && <p className="text-xs text-slate-400 italic">Henüz güncelleme yok</p>}
                                        <div className="space-y-2 max-h-48 overflow-y-auto">
                                            {finding.statusLogs.map(log => (
                                                <div key={log.id} className="text-xs border-l-2 border-blue-200 pl-3 py-1">
                                                    <p className="text-[10px] text-slate-400 font-mono mb-0.5">{fmtDatetime(log.entryDate)} {log.authorName && `— ${log.authorName}`}</p>
                                                    <p className="text-slate-700 leading-relaxed">{log.text}</p>
                                                </div>
                                            ))}
                                        </div>
                                        {caps.canAddStatusNote && <div className="border-t border-slate-100 pt-3 space-y-2">
                                            <textarea
                                                value={logText}
                                                onChange={e => setLogText(e.target.value)}
                                                rows={2}
                                                placeholder="Güncel durum notu ekle…"
                                                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-blue-300 outline-none resize-none"
                                            />
                                            <Button size="sm" variant="primary" onClick={addLog} disabled={logSaving || !logText.trim()} className="w-full">
                                                {logSaving ? 'Kaydediliyor…' : 'Not Ekle'}
                                            </Button>
                                        </div>}
                                    </div>
                                </DetailSection>

                                {(finding.controlTest || (finding.referencingTests?.length ?? 0) > 0 || (finding.testLinks?.length ?? 0) > 0) && (
                                    <DetailSection title="İlişkili Kontrol Testleri">
                                        <div className="space-y-2 text-xs">
                                            {finding.controlTest && <Link href={`/controls/testing/${finding.controlTest.id}`} className="block rounded-lg border border-blue-200 bg-blue-50 p-2 hover:border-blue-400"><strong>İlk tespit testi:</strong> {finding.controlTest.testNo} {finding.controlTest.periodLabel ? `· ${finding.controlTest.periodLabel}` : ''}</Link>}
                                            {(finding.testLinks ?? []).filter(l => !(finding.referencingTests ?? []).some(r => r.id === l.controlTest.id)).map(l => <Link key={l.id} href={`/controls/testing/${l.controlTest.id}`} className="block rounded-lg border border-violet-200 bg-violet-50 p-2 hover:border-violet-400" data-testid="finding-test-link"><strong>İlişkilendiren kontrol testi:</strong> {l.controlTest.testNo} {l.controlTest.periodLabel ? `· ${l.controlTest.periodLabel}` : ''}<span className="block mt-1 text-slate-600">Kontrol: {l.controlTest.control.controlId} — {l.controlTest.control.name}</span></Link>)}
                                            {(finding.referencingTests ?? []).map(test => <Link key={test.id} href={`/controls/testing/${test.id}`} className="block rounded-lg border border-amber-200 bg-amber-50 p-2 hover:border-amber-400"><strong>Devam eden sorun referansı:</strong> {test.testNo} {test.periodLabel ? `· ${test.periodLabel}` : ''}{test.referenceReason ? <span className="block mt-1 text-slate-600">{test.referenceReason}</span> : null}</Link>)}
                                        </div>
                                    </DetailSection>
                                )}

                                {/* Birim Cevabı & İKS Değerlendirmesi */}
                                {finding.birimCevabi && (
                                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                                        <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest mb-2">Birim Cevabı</p>
                                        <p className="text-xs text-slate-700 leading-relaxed">{finding.birimCevabi}</p>
                                    </div>
                                )}
                                {finding.internalControlAssessment && (
                                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                                        <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest mb-2">İç Kontrol Değerlendirmesi</p>
                                        <p className="text-xs text-slate-700 leading-relaxed">{finding.internalControlAssessment}</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* ═══════ AKSİYONLAR TAB ═══════ */}
                {activeTab === 'aksiyonlar' && (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 max-w-3xl">
                                <h2 className="text-lg font-bold text-slate-900">Düzeltici Aksiyonlar</h2>
                                <p className="text-sm text-slate-500 mt-0.5">Aksiyonu 1. kontrolcü girer, 2. kontrolcü onaylar. Onaydan sonra hedef tarihte takip çalışması oluşur; bulgunun hedef tarihi en ileri aksiyona göre hesaplanır.</p>
                            </div>
                            {caps.canCreateAction && <Button variant="primary" size="md" onClick={() => setAddActionOpen(true)}>+ Aksiyon Ekle</Button>}
                        </div>

                        {finding.actions.length === 0 ? (
                            <div className="bg-white border border-dashed border-slate-200 rounded-xl">
                                <EmptyState
                                    title="Henüz aksiyon yok"
                                    description="Düzeltici bir aksiyon tanımlayın"
                                    icon={<svg className="w-12 h-12 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>}
                                    actionLabel={caps.canCreateAction ? 'Aksiyon Ekle' : undefined}
                                    onAction={caps.canCreateAction ? () => setAddActionOpen(true) : undefined}
                                />
                            </div>
                        ) : (
                            <div className="space-y-4" data-testid="finding-actions">
                                {finding.actions.map(action => {
                                    const sCfg = actionStatusConfig[action.status] || { label: action.status, variant: 'neutral' as BV };
                                    const aOverdue = action.status !== 'KAPATILDI' && getDaysLeft(action.dueDate) !== null && getDaysLeft(action.dueDate)! < 0;
                                    const relFU = finding.followUps.filter(f => f.actionId === action.id);
                                    const aCaps = action.capabilities ?? NO_ACTION_CAPS;
                                    const isDeleted = !!action.deletedAt;
                                    const deletionPending = !!action.deletionRequestedAt && !isDeleted;
                                    const apCfg = approvalStateConfig[action.approvalState ?? 'ONAYLANDI'];
                                    const op = (o: Parameters<typeof api.findingActionOp>[2], okTitle: string, okText: string, reason?: string) =>
                                        runOp(() => api.findingActionOp(finding.id, action.id, o, reason), okTitle, okText);
                                    // Sol şerit rengi durumu tek bakışta verir.
                                    // Sol şerit rengi durumu tek bakışta verir (ortak RecordCard).
                                    const tone: RecordTone = isDeleted ? 'neutral' : aOverdue ? 'danger'
                                        : action.status === 'KAPATILDI' ? 'success'
                                        : action.status === 'TAMAMLANDI' ? 'info'
                                        : action.status === 'DEVAM_EDIYOR' ? 'progress'
                                        : action.status === 'YETERSIZ' ? 'warning' : 'neutral';
                                    return (
                                        <RecordCard key={action.id} code={action.actionId} href={`/actions/${action.id}`} tone={tone} codeTone="progress" muted={isDeleted}
                                            badges={<>
                                                {isDeleted ? <StatusBadge variant="neutral">Silindi</StatusBadge> : <StatusBadge variant={sCfg.variant}>{sCfg.label}</StatusBadge>}
                                                {!isDeleted && apCfg && <StatusBadge variant={apCfg.variant} dot>{apCfg.label}</StatusBadge>}
                                                {deletionPending && <StatusBadge variant="critical" dot>Silme onayı bekliyor</StatusBadge>}
                                                {aOverdue && !isDeleted && <StatusBadge variant="critical" dot>Gecikmiş</StatusBadge>}
                                            </>}
                                            title={action.description}
                                            actions={<>
                                                        {aCaps.canSubmit && (
                                                            <Button variant="primary" size="sm" title={action.secondController ? `Onaylayacak: ${action.secondController.firstName} ${action.secondController.lastName}` : undefined}
                                                                onClick={() => op('submit', 'Onaya gönderildi', `${action.actionId} ${action.secondController ? `${action.secondController.firstName} ${action.secondController.lastName}` : 'ikinci kontrolcü'} onayına gönderildi.`).catch(() => {})}>
                                                                {action.secondController ? `${action.secondController.firstName} ${action.secondController.lastName} onayına gönder` : '2. kontrolcü onayına gönder'}
                                                            </Button>
                                                        )}
                                                        {action.approvalState === 'ONAY_BEKLIYOR' && action.firstControllerId === user?.id && (
                                                            <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${action.actionId} — onaydan geri çek`, label: 'Not (isteğe bağlı)', confirm: 'Geri çek', optional: true,
                                                                onSubmit: (r) => runOp(() => api.workflowTransition('ACTION', action.id, 'WITHDRAW', r || undefined), 'Geri çekildi', `${action.actionId} onay talebi geri çekildi; yeniden düzenlenebilir.`) })}>Onaydan geri çek</Button>
                                                        )}
                                                        {action.deletionRequestedAt && !action.deletedAt && action.deletionRequestedById === user?.id && (
                                                            <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${action.actionId} — silme talebini geri çek`, label: 'Not (isteğe bağlı)', confirm: 'Geri çek', optional: true,
                                                                onSubmit: (r) => runOp(() => api.withdrawDeletion('ACTION', action.id, r), 'Geri çekildi', `${action.actionId} silme talebi geri çekildi.`) })}>Silme talebini geri çek</Button>
                                                        )}
                                                        {aCaps.canApprove && (
                                                            <Button variant="success" size="sm" onClick={() => op('approve', 'Onaylandı', `${action.actionId} onaylandı; takip çalışması oluşturuldu.`).catch(() => {})}>Onayla</Button>
                                                        )}
                                                        {aCaps.canApprove && (
                                                            <Button variant="danger" size="sm" onClick={() => askReason({ title: `${action.actionId} — reddet`, label: 'Ret gerekçesi', confirm: 'Reddet', danger: true,
                                                                onSubmit: (r) => op('reject', 'Reddedildi', 'Aksiyon birinci kontrolcüye düzeltme için döndü.', r) })}>Reddet</Button>
                                                        )}
                                                        {aCaps.canRevert && (
                                                            <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${action.actionId} — onayı geri al`, label: 'Onayı geri alma gerekçesi', confirm: 'Onayı geri al', danger: true,
                                                                onSubmit: (r) => op('revert', 'Onay geri alındı', 'Aksiyon taslağa döndü; başlamamış takip çalışması iptal edildi.', r) })}>Onayı geri al</Button>
                                                        )}
                                                        {aCaps.canDecideDelete && (
                                                            <Button variant="danger" size="sm" onClick={() => op('delete-approve', 'Silindi', `${action.actionId} ve bağlı takip çalışmaları silindi.`).catch(() => {})}>Silmeyi onayla</Button>
                                                        )}
                                                        {aCaps.canDecideDelete && (
                                                            <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${action.actionId} — silme talebini reddet`, label: 'Ret gerekçesi', confirm: 'Silme talebini reddet',
                                                                onSubmit: (r) => op('delete-reject', 'Silme reddedildi', 'Aksiyon korunuyor.', r) })}>Silmeyi reddet</Button>
                                                        )}
                                                        {aCaps.canRequestDelete && (
                                                            <Button variant="ghost" size="sm" onClick={() => askReason({ title: `${action.actionId} — silme talebi`, label: 'Silme gerekçesi (yönetici onayına gider)', confirm: 'Silme talebi gönder', danger: true, info: <DeletionApproversNote />,
                                                                onSubmit: (r) => op('delete-request', 'Silme talebi gönderildi', 'Yönetici onaylayınca aksiyon silinecek.', r) })}>Sil</Button>
                                                        )}
                                                        {!aCaps.canEdit && aCaps.canComplete && (
                                                            <Button variant="success" size="sm" onClick={() => completeOwnAction(action)}>
                                                                Tamamlandı Olarak Bildir
                                                            </Button>
                                                        )}
                                                        {aCaps.canEdit && (
                                                            <Button variant="secondary" size="sm"
                                                                onClick={() => {
                                                                    setEditAction(action);
                                                                    setAddActionOpen(true);
                                                                }}
                                                                icon={<svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>}
                                                            >
                                                                Düzenle
                                                            </Button>
                                                        )}
                                            </>}
                                            fields={<FieldGrid>
                                                <Field label="Sorumlu">{action.owner ? `${action.owner.firstName} ${action.owner.lastName}` : '—'}</Field>
                                                <Field label="Birim">{action.responsibleDepartment || '—'}</Field>
                                                <Field label="Hedef tarih"><span className={aOverdue ? 'text-red-600' : ''}>{fmt(action.dueDate)}{action.completedAt && <span className="block text-xs font-medium text-emerald-600">Kapandı: {fmt(action.completedAt)}</span>}</span></Field>
                                                <Field label="Kontrolcüler">{action.firstController || action.secondController
                                                    ? `${personName(action.firstController)} · ${personName(action.secondController)}`
                                                    : <span className="text-amber-700">Atanmamış</span>}</Field>
                                            </FieldGrid>}
                                            footer={<>
                                                <FileUpload
                                                    inline
                                                    attachmentKind="action"
                                                    attachments={(action.attachments || []).map(toAttachmentMeta)}
                                                    disabled={!aCaps.canManageAttachments}
                                                    onUpload={(meta) => uploadActionAttachment(action.id, meta)}
                                                    onUpdate={(att, patch) => { if (att.id) return updateActionAttachment(action.id, att.id, patch); }}
                                                    onRemove={(att) => { if (att.id) removeActionAttachment(action.id, att.id); }}
                                                />
                                                <span className="hidden sm:block h-6 w-px bg-slate-200" aria-hidden />
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Takip çalışmaları</span>
                                                    {relFU.length === 0 ? <span className="text-xs text-slate-400">Henüz yok</span> : relFU.map(fu => {
                                                        const fuCfg = followUpStatusConfig[fu.status] || { label: fu.status, variant: 'neutral' as BV };
                                                        return (
                                                            <Link key={fu.id} href={`/follow-ups/${fu.id}`}
                                                                className="flex items-center gap-1.5 h-8 px-2.5 bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-lg text-xs transition-colors">
                                                                <span className="font-mono text-blue-700 font-semibold">{fu.followUpId}</span>
                                                                <span className="text-slate-600">{fuCfg.label}</span>
                                                            </Link>
                                                        );
                                                    })}
                                                </div>
                                            </>}
                                        >
                                                {action.notes && <p className="text-sm text-slate-700 mt-4 bg-slate-50 rounded-lg px-3 py-2.5 border border-slate-100 whitespace-pre-wrap">{action.notes}</p>}
                                                {(action.rejectionReason || action.revertReason || action.deletionReason || action.deletionRejectionReason) && (
                                                    <div className="mt-3 space-y-2">
                                                        {action.approvalState === 'REDDEDILDI' && action.rejectionReason && <ReasonBox tone="red" title="Ret gerekçesi" text={action.rejectionReason} />}
                                                        {action.approvalState === 'TASLAK' && action.revertedAt && action.revertReason && <ReasonBox tone="amber" title="Onay geri alındı" text={action.revertReason} />}
                                                        {(deletionPending || isDeleted) && action.deletionReason && <ReasonBox tone="slate" title={isDeleted ? 'Silme gerekçesi' : 'Silme talebi'} text={action.deletionReason} />}
                                                        {!deletionPending && !isDeleted && action.deletionRejectionReason && <ReasonBox tone="slate" title="Silme talebi reddedildi" text={action.deletionRejectionReason} />}
                                                    </div>
                                                )}
                                        </RecordCard>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* ═══════ TAKİP ÇALIŞMALARI TAB ═══════ */}
                {activeTab === 'takip' && (
                    <div className="space-y-4">
                        <div className="flex items-start justify-between">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-700">Bulgu Takip Çalışmaları</h2>
                                <p className="text-xs text-slate-500 mt-0.5">Aksiyonlar oluşturulunca otomatik açılır. Takip sonucu ana bulguda güncellenir (append-only log).</p>
                            </div>
                            <Button variant="secondary" size="sm" onClick={() => { setSelectedFollowUp(null); setFollowUpOpen(true); }}
                                icon={<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>}
                            >
                                Manuel Takip
                            </Button>
                        </div>

                        {finding.followUps.length === 0 ? (
                            <div className="bg-white border border-dashed border-slate-200 rounded-xl">
                                <EmptyState
                                    title="Henüz takip çalışması yok"
                                    description="Aksiyon eklediğinizde otomatik oluşturulur"
                                    icon={<svg className="w-12 h-12 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>}
                                />
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {finding.followUps.map(fu => {
                                    const isPendingApproval = fu.status === 'TAMAMLANDI' && fu.approvalStatus === 'BEKLIYOR' && !!fu.result;
                                    const isApproved = fu.status === 'ONAYLANDI' || fu.approvalStatus === 'ONAYLANDI';
                                    const isRevisionRequired = fu.approvalStatus === 'REDDEDILDI';
                                    const fuDeleted = !!fu.deletedAt;
                                    const fuDeletionPending = !!fu.deletionRequestedAt && !fuDeleted;
                                    const isMaker = !fu.assigneeId || fu.assigneeId === user?.id;
                                    const isChecker = !!fu.secondControllerId && fu.secondControllerId === user?.id;
                                    const canEditFollowUp = !isPendingApproval && !isApproved && !fuDeleted && !fuDeletionPending && fu.status !== 'IPTAL' && isMaker;
                                    const fuOp = (o: Parameters<typeof api.followUpOp>[2], okTitle: string, okText: string, reason?: string) =>
                                        runOp(() => api.followUpOp(finding.id, fu.id, o, reason), okTitle, okText);
                                    const fuCfg = fuDeleted ? { label: 'Silindi', variant: 'neutral' as BV } : isPendingApproval
                                        ? { label: 'Onay Bekliyor', variant: 'warning' as BV }
                                        : isRevisionRequired
                                            ? { label: 'Revizyon Gerekli', variant: 'high' as BV }
                                            : isApproved && fu.resolutionOutcome === 'ERTELENDI'
                                                ? { label: 'Ertelendi', variant: 'neutral' as BV }
                                                : (followUpStatusConfig[fu.status] || { label: fu.status, variant: 'neutral' as BV });
                                    const resOutCfg = fu.resolutionOutcome ? resolutionConfig[fu.resolutionOutcome] : null;
                                    const linkedAction = finding.actions.find(a => a.id === fu.actionId);
                                    return (
                                        <div id={`follow-up-${fu.id}`} key={fu.id} className={`bg-white border border-l-4 ${fuDeleted || fu.status === 'IPTAL' ? 'border-l-slate-300 opacity-70' : isApproved ? 'border-l-emerald-500' : isPendingApproval ? 'border-l-blue-500' : isRevisionRequired ? 'border-l-orange-500' : fu.status === 'DEVAM_EDIYOR' ? 'border-l-amber-400' : 'border-l-slate-300'} rounded-xl shadow-sm overflow-hidden scroll-mt-24 ${searchParams.get('followUpId') === fu.id ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200'}`}>
                                            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between px-5 py-4 bg-slate-50/50 border-b border-slate-100">
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <Link href={`/follow-ups/${fu.id}`} className="font-mono text-sm font-bold text-blue-700 hover:underline">
                                                            {fu.followUpId}
                                                        </Link>
                                                        <StatusBadge variant={fuCfg.variant}>{fuCfg.label}</StatusBadge>
                                                        {fuDeletionPending && <StatusBadge variant="critical" dot>Silme onayı bekliyor</StatusBadge>}
                                                        {resOutCfg && <StatusBadge variant={resOutCfg.variant} dot>{resOutCfg.label}</StatusBadge>}
                                                        {fu.newActionRequired && <StatusBadge variant="high">Yeni Aksiyon Gerekli</StatusBadge>}
                                                    </div>
                                                    <div className="flex items-center gap-3 mt-1 text-xs text-slate-400">
                                                        {linkedAction && <Link href={`/actions/${linkedAction.id}`} className="text-orange-600 font-medium hover:underline">{linkedAction.actionId}</Link>}
                                                        {fu.plannedDate && <span>Planlanan: {fmt(fu.plannedDate)}</span>}
                                                        {fu.newFollowUpDate && <span className="text-amber-600">Yeni: {fmt(fu.newFollowUpDate)}</span>}
                                                        <span>{fmtDatetime(fu.createdAt)}</span>
                                                    </div>
                                                    {/* Takibin kaynağı olan aksiyonun açıklaması — kartta doğrudan okunur. */}
                                                    {linkedAction && (
                                                        <ActionDescription text={linkedAction.description} className="mt-3 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 max-w-5xl" />
                                                    )}
                                                    {!fuDeleted && fu.status !== 'IPTAL' && (
                                                        <div className="mt-2.5">
                                                            <WorkflowBar type="FOLLOW_UP" id={fu.id} compact onChanged={() => load()} refreshKey={`${fu.status}:${fu.approvalStatus}:${fu.deletionRequestedAt ?? ''}`} />
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 flex-wrap shrink-0">
                                                    {isPendingApproval && fu.secondControllerId === user?.id && (
                                                        <Button variant="success" size="sm" onClick={() => approveFollowUp(fu.id)}>Onayla</Button>
                                                    )}
                                                    {isPendingApproval && fu.secondControllerId === user?.id && (
                                                        <Button variant="danger" size="sm" onClick={() => rejectFollowUp(fu.id)}>Reddet</Button>
                                                    )}
                                                    {isApproved && isChecker && !fuDeleted && (
                                                        <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${fu.followUpId} — onayı geri al`, label: 'Onayı geri alma gerekçesi', confirm: 'Onayı geri al', danger: true,
                                                            onSubmit: (r) => fuOp('revert', 'Onay geri alındı', 'Takip birinci kontrolcünün düzenlemesine döndü; onayın sonuçları geri alındı.', r) })}>Onayı geri al</Button>
                                                    )}
                                                    {fuDeletionPending && canDecideDeletion(fu) && (
                                                        <Button variant="danger" size="sm" onClick={() => fuOp('delete-approve', 'Silindi', `${fu.followUpId} silindi.`).catch(() => {})}>Silmeyi onayla</Button>
                                                    )}
                                                    {fuDeletionPending && canDecideDeletion(fu) && (
                                                        <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${fu.followUpId} — silme talebini reddet`, label: 'Ret gerekçesi', confirm: 'Silme talebini reddet',
                                                            onSubmit: (r) => fuOp('delete-reject', 'Silme reddedildi', 'Takip çalışması korunuyor.', r) })}>Silmeyi reddet</Button>
                                                    )}
                                                    {isPendingApproval && fu.assigneeId === user?.id && (
                                                        <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${fu.followUpId} — onaydan geri çek`, label: 'Not (isteğe bağlı)', confirm: 'Geri çek', optional: true,
                                                            onSubmit: (r) => runOp(() => api.workflowTransition('FOLLOW_UP', fu.id, 'WITHDRAW', r || undefined), 'Geri çekildi', `${fu.followUpId} onay talebi geri çekildi; yeniden düzenlenebilir.`) })}>Onaydan geri çek</Button>
                                                    )}
                                                    {fuDeletionPending && fu.deletionRequestedById === user?.id && (
                                                        <Button variant="secondary" size="sm" onClick={() => askReason({ title: `${fu.followUpId} — silme talebini geri çek`, label: 'Not (isteğe bağlı)', confirm: 'Geri çek', optional: true,
                                                            onSubmit: (r) => runOp(() => api.withdrawDeletion('FOLLOW_UP', fu.id, r), 'Geri çekildi', `${fu.followUpId} silme talebi geri çekildi.`) })}>Silme talebini geri çek</Button>
                                                    )}
                                                    {canEditFollowUp && !!fu.secondControllerId && (
                                                        <Button variant="ghost" size="sm" onClick={() => askReason({ title: `${fu.followUpId} — silme talebi`, label: 'Silme gerekçesi (yönetici onayına gider)', confirm: 'Silme talebi gönder', danger: true, info: <DeletionApproversNote />,
                                                            onSubmit: (r) => fuOp('delete-request', 'Silme talebi gönderildi', 'Yönetici onaylayınca takip silinecek.', r) })}>Sil</Button>
                                                    )}
                                                    <Button variant="secondary" size="sm" onClick={() => { setSelectedFollowUp(fu); setFollowUpOpen(true); }}>
                                                        {canEditFollowUp ? 'Düzenle' : 'Görüntüle'}
                                                    </Button>
                                                </div>
                                            </div>
                                            <div className="p-5 space-y-3">
                                                {fu.currentStatusDetail && (
                                                    <div>
                                                        <p className="text-[10px] font-bold text-amber-600 uppercase tracking-widest mb-1">Güncel Durum</p>
                                                        <p className="text-sm text-slate-700 bg-amber-50 border border-amber-100 rounded-lg p-3 leading-relaxed whitespace-pre-wrap">{fu.currentStatusDetail}</p>
                                                    </div>
                                                )}
                                                <div className="grid grid-cols-2 gap-4">
                                                    {fu.birimCevabi && (
                                                        <div>
                                                            <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest mb-1">Birim Cevabı</p>
                                                            <p className="text-xs text-slate-700 bg-blue-50 border border-blue-100 rounded-lg p-3">{fu.birimCevabi}</p>
                                                        </div>
                                                    )}
                                                    {fu.internalControlAssessment && (
                                                        <div>
                                                            <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest mb-1">İKS Değerlendirmesi</p>
                                                            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">{fu.internalControlAssessment}</p>
                                                        </div>
                                                    )}
                                                </div>
                                                {fu.result && (
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Sonuç:</span>
                                                        <StatusBadge variant={fu.result === 'YETERLI' ? 'success' : fu.result === 'YENI_AKSIYON_GEREKLI' ? 'high' : 'critical'} dot>
                                                            {fu.result === 'YETERLI' ? 'Yeterli' : fu.result === 'YENI_AKSIYON_GEREKLI' ? 'Yeni Aksiyon Gerekli' : 'Yetersiz'}
                                                        </StatusBadge>
                                                    </div>
                                                )}
                                                {fu.revertReason && !isApproved && <ReasonBox tone="amber" title="Onay geri alındı" text={fu.revertReason} />}
                                                {(fuDeletionPending || fuDeleted) && fu.deletionReason && <ReasonBox tone="slate" title={fuDeleted ? 'Silme gerekçesi' : 'Silme talebi'} text={fu.deletionReason} />}
                                                {!fuDeletionPending && !fuDeleted && fu.deletionRejectionReason && <ReasonBox tone="slate" title="Silme talebi reddedildi" text={fu.deletionRejectionReason} />}
                                                {fu.rejectionReason && (
                                                    <div className="rounded-lg border border-red-200 bg-red-50 p-3">
                                                        <p className="text-[10px] font-bold uppercase tracking-widest text-red-600">Ret Gerekçesi</p>
                                                        <p className="mt-1 text-sm text-red-800">{fu.rejectionReason}</p>
                                                    </div>
                                                )}
                                                {/* FollowUp attachments */}
                                                {(fu.attachments || []).length > 0 && (
                                                        <FileUpload
                                                            attachmentKind="follow-up"
                                                            compact
                                                        attachments={(fu.attachments || []).map(toAttachmentMeta)}
                                                            onUpload={(meta) => uploadFollowUpAttachment(fu.id, meta)}
                                                            onUpdate={(att, patch) => { if (att.id) return updateFollowUpAttachment(fu.id, att.id, patch); }}
                                                        onRemove={(att) => { if (att.id) removeFollowUpAttachment(fu.id, att.id); }}
                                                    />
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* ═══════ RİSKLER TAB ═══════ */}
                {activeTab === 'riskler' && (
                    <RiskLinksPanel
                        risks={finding.linkedRisks}
                        editable={caps.canLinkRisk && finding.workflowStatus !== 'IPTAL'}
                        onLink={async (riskId) => { await api.linkRiskToFinding(finding.id, riskId); await load(); }}
                        onUnlink={async (riskId) => { await api.unlinkRiskFromFinding(finding.id, riskId); await load(); }}
                    />
                )}

                {/* ═══════ EKLER TAB ═══════ */}
                {activeTab === 'ekler' && (
                    <DetailSection title="Bulgu Ekleri">
                            <FileUpload
                                attachmentKind="finding"
                                attachments={finding.attachments.map(toAttachmentMeta)}
                                disabled={!caps.canManageAttachments}
                                onUpload={uploadFindingAttachment}
                                onUpdate={(att, patch) => { if (att.id) return updateFindingAttachment(att.id, patch); }}
                            onRemove={(att) => { if (att.id) removeFindingAttachment(att.id); }}
                            label=""
                        />
                    </DetailSection>
                )}

                {/* ═══════ TARİHÇE TAB ═══════ */}
                {activeTab === 'tarihce' && (
                    <DetailSection title="Denetim İzi (Audit Trail)">
                        <p className="text-xs text-slate-500 mb-5">Bulgu üzerindeki tüm işlemler kronolojik olarak kaydedilmektedir.</p>
                        {historyFailed ? (
                            <EmptyState title="Tarihçe yüklenemedi" description="Denetim izi alınamadı; bulgu bilgileri günceldir." actionLabel="Tekrar Dene" onAction={() => load()} />
                        ) : (
                            <Timeline items={timelineItems} emptyText="Henüz kayıt yok." />
                        )}
                    </DetailSection>
                )}
            </div>

            {/* ── Workflow Dialog ──────────────────────────────────────────────── */}
            {workflowAction && (
                <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
                        <div className="px-6 py-5 border-b border-slate-100">
                            <h3 className="text-base font-semibold text-slate-900">
                                {workflowAction === 'mutabakata-gonder'         && 'Mutabakata Gönder'}
                                {workflowAction === 'ic-kontrol-onayina-gonder' && 'İKS Onayına Gönder'}
                                {workflowAction === 'mutabakat-onayla'          && 'Mutabakatı Onayla'}
                                {workflowAction === 'mutabakat-geri-gonder'     && 'Birime Geri Gönder'}
                                {workflowAction === 'iptal-et'                  && 'Bulguyu İptal Et'}
                                {workflowAction === 'kapat'                     && 'Bulguyu Kapat'}
                                {workflowAction === 'yeniden-ac'                && 'Bulguyu Yeniden Aç'}
                            </h3>
                        </div>
                        <div className="p-6 space-y-4">
                            {workflowAction === 'mutabakata-gonder' && (
                                <p className="text-sm text-slate-600">Bu bulgu mutabakata gönderilecek ve iletişim kişisine bildirim yapılacak. Onaylıyor musunuz?</p>
                            )}
                            {workflowAction === 'kapat' && (
                                <p className="text-sm text-slate-600">Bulgu ancak <b>tüm düzeltici aksiyonlar KAPATILDI</b> durumundaysa kapatılabilir. Kapanış tarihi sunucu tarafından atanır.</p>
                            )}
                            {(workflowAction === 'kapat' || workflowAction === 'yeniden-ac') && (
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 uppercase block mb-1.5">Gerekçe *</label>
                                    <textarea value={workflowInput} onChange={e => setWorkflowInput(e.target.value)} rows={3}
                                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-300 outline-none resize-none"
                                        placeholder="Gerekçeyi yazın…" />
                                </div>
                            )}
                            {(workflowAction === 'ic-kontrol-onayina-gonder' || workflowAction === 'mutabakat-onayla') && (
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 uppercase block mb-1.5">
                                        {workflowAction === 'ic-kontrol-onayina-gonder' ? 'Birim Cevabı' : 'İç Kontrol Değerlendirmesi'}
                                    </label>
                                    <textarea value={workflowInput} onChange={e => setWorkflowInput(e.target.value)} rows={4}
                                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-300 outline-none resize-none"
                                        placeholder="Metni girin…" />
                                </div>
                            )}
                            {(workflowAction === 'mutabakat-geri-gonder' || workflowAction === 'iptal-et') && (
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 uppercase block mb-1.5">Gerekçe *</label>
                                    <textarea value={workflowInput} onChange={e => setWorkflowInput(e.target.value)} rows={3}
                                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-red-300 outline-none resize-none"
                                        placeholder="Gerekçeyi yazın…" />
                                </div>
                            )}
                        </div>
                        <div className="px-6 pb-6 flex justify-end gap-3">
                            <Button variant="secondary" size="sm" onClick={() => { setWorkflowAction(null); setWorkflowInput(''); }}>İptal</Button>
                            <Button variant={workflowAction === 'iptal-et' ? 'danger' : 'primary'} size="sm" onClick={submitWorkflow} disabled={workflowLoading}>
                                {workflowLoading ? 'İşleniyor…' : 'Onayla'}
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Modals ────────────────────────────────────────────────────────── */}
            {addActionOpen && (
                <AddActionModal
                    findingId={finding.id}
                    findingData={finding}
                    isOpen={addActionOpen}
                    action={editAction}
                    onClose={() => {
                        setAddActionOpen(false);
                        setEditAction(null);
                    }}
                    onSubmit={async (data) => {
                        if (editAction) {
                            const completing = data.status === 'TAMAMLANDI' && !['TAMAMLANDI', 'COMPLETED'].includes(editAction.status);
                            const { status, ...details } = data;
                            await api.updateFindingAction(finding.id, editAction.id, completing ? details : data);
                            if (completing) {
                                await api.completeAction(editAction.id, (editAction.attachments || []).map((a: Attachment) => a.id));
                            }
                        } else {
                            await api.createFindingAction(finding.id, data);
                        }
                        load(); setActiveTab('aksiyonlar');
                    }}
                />
            )}

            {followUpOpen && (
                <FindingFollowUpModal
                    findingId={finding.id}
                    followUp={selectedFollowUp}
                    actions={finding.actions}
                    readOnly={!!selectedFollowUp && (
                        selectedFollowUp.status === 'ONAYLANDI'
                        || selectedFollowUp.approvalStatus === 'ONAYLANDI'
                        || (selectedFollowUp.status === 'TAMAMLANDI' && selectedFollowUp.approvalStatus === 'BEKLIYOR' && !!selectedFollowUp.result)
                        || (!!selectedFollowUp.assigneeId && selectedFollowUp.assigneeId !== user?.id)
                        || !!selectedFollowUp.deletedAt || !!selectedFollowUp.deletionRequestedAt || selectedFollowUp.status === 'IPTAL'
                    )}
                    isOpen={followUpOpen}
                    onClose={() => { setFollowUpOpen(false); setSelectedFollowUp(null); }}
                    onSuccess={() => load()}
                />
            )}
            <Modal open={reasonDialog !== null} onClose={() => !reasonBusy && setReasonDialog(null)} title={reasonDialog?.title} size="md"
                footer={<>
                    <Button variant="secondary" onClick={() => setReasonDialog(null)} disabled={reasonBusy}>Vazgeç</Button>
                    <Button variant={reasonDialog?.danger ? 'danger' : 'primary'} loading={reasonBusy} disabled={!reasonDialog?.optional && !reasonText.trim()}
                        onClick={async () => {
                            if (!reasonDialog || (!reasonDialog.optional && !reasonText.trim())) return;
                            setReasonBusy(true);
                            try { await reasonDialog.onSubmit(reasonText.trim()); setReasonDialog(null); } catch { /* hata bildirildi */ }
                            finally { setReasonBusy(false); }
                        }}>{reasonDialog?.confirm}</Button>
                </>}>
                {reasonDialog?.info}
                <Textarea label={reasonDialog?.label} value={reasonText} onChange={e => setReasonText(e.target.value)} rows={4} maxLength={2000} />
            </Modal>
        </DetailShell>
    );
}
