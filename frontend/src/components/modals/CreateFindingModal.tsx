'use client';

import React, { useState, useEffect } from 'react';
import api from '@/lib/api';
import { Modal, Button, StatusBadge, FileUpload } from '../ui';
import { useToast } from '../ui/Toast';

interface User {
    id: string;
    firstName: string;
    lastName: string;
    department?: string;
}

interface Control {
    id: string;
    controlId: string;
    name: string;
    gmy?: string;
    directorate?: string;
    contactPersonId?: string | null;
    owner?: { id: string; firstName?: string; lastName?: string; department?: string };
}

interface Directorate {
    id: string;
    name: string;
}

interface CreateFindingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: (finding?: any) => void;
    controlContext?: Control | null;
    testContext?: {
        id: string;
        controlId: string;
        controlUID: string;
        name: string;
        directorate?: string;
        gmy?: string;
        assignee?: string;
        assigneeEmail?: string;
    } | null;
    editContext?: any;
    // Yeni ControlTest sayfasından gelen ön-doldurma verisi
    prefillData?: {
        controlId?: string;
        controlTestId?: string;
        directorateId?: string;
    } | null;
}

// Bulgu Türü: BT = Bilgi Teknolojileri, IB = İş Birimleri
const findingTypeOptions = [
    { value: 'BT', label: 'Bilgi Teknolojileri Birimleri Bulgusu' },
    { value: 'IB', label: 'İş Birimleri Bulgusu' },
];

// İş kuralı: Önem Derecesi yalnızca KZ (Kontrol Zayıflığı) / KD (Kayda Değer Kontrol Eksikliği).
const severityOptions = [
    { value: 'CRITICAL', label: 'KZ', sublabel: 'Kontrol Zayıflığı',            color: 'border-rose-500 bg-rose-50 text-rose-700 ring-rose-500' },
    { value: 'HIGH',     label: 'KD', sublabel: 'Kayda Değer Kontrol Eksikliği', color: 'border-orange-500 bg-orange-50 text-orange-700 ring-orange-500' },
];

// Bulgunun durumu: "Kapatıldı" bu formdan seçilemez — kapanış yalnız kapanış değerlendirmesi
// (1. kontrolcü gönderir, 2. kontrolcü onaylar) ile olur; sunucu da reddeder (SELECTABLE_STATUSES).
// Yeni bulgu her zaman "Devam Ediyor" açılır.
const statusOptions = [
    { value: 'IN_PROGRESS',       label: 'Devam Ediyor' },
    { value: 'PARTIALLY_CLOSED',  label: 'Kısmen Kapatıldı' },
];

export function CreateFindingModal({
    isOpen,
    onClose,
    onSuccess,
    controlContext,
    testContext,
    editContext,
    prefillData,
}: CreateFindingModalProps) {
    const { success: showToastSuccess, error: showToastError } = useToast();
    const [loading, setLoading] = useState(false);
    const [controls, setControls] = useState<Control[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [directorates, setDirectorates] = useState<Directorate[]>([]);

    const [formData, setFormData] = useState({
        findingType: 'BT',
        controlId: '',
        description: '',
        summary: '',
        gmy: '',
        relatedDepartment: '',
        directorateId: '',
        responsiblePerson: '',
        iletisimKisisi: '',
        status: 'IN_PROGRESS',
        severity: '',
        internalControlAssessment: '',
        currentStatusDetail: '',
        birimCevabi: '',
        // Öngörülen tamamlanma tarihi artık bağlı aksiyonların hedef tarihlerinden
        // backend'de hesaplanır (Madde 4) — burada yalnızca görüntülenir, salt okunur.
        targetResolutionDate: '',
        closedDate: '',
        testDate: '',
        attachment: '',
        assigneeId: '',
        // Boş = kontrol noktasının (dönem kontrolü / kontrol testi) kontrolcüleri kullanılır.
        firstControllerId: '',
        secondControllerId: '',
        sendEmail: true,
    });
    const [approvers, setApprovers] = useState<User[]>([]);

    const [actions, setActions] = useState<any[]>([
        { description: '', ownerId: '', responsibleDepartment: '', dueDate: '', attachments: [], notes: '' }
    ]);

    useEffect(() => {
        if (!isOpen) return;

        const formatDateForInput = (d: any) => {
            if (!d) return '';
            try { return new Date(d).toISOString().split('T')[0]; }
            catch { return ''; }
        };

        const loadInitData = async () => {
            try {
                let userList: User[] = [];
                try {
                    userList = await api.getUserChoices() as User[];
                } catch { /* yetki yoksa boş liste */ }
                setUsers(userList || []);
                try { setApprovers(await api.getApproverChoices() as User[]); } catch { setApprovers([]); }

                const res = await api.getControls() as any;
                const controlList: Control[] = Array.isArray(res) ? res : (res?.data || []);
                setControls(controlList);
                // İletişim kişisi kontrolde kullanıcı kimliği olarak tutulur; formda ad-soyad gösterilir.
                const contactNameOf = (c?: Control) => {
                    const u = c?.contactPersonId ? userList.find(x => x.id === c.contactPersonId) : undefined;
                    return u ? `${u.firstName} ${u.lastName}`.trim() : '';
                };

                try {
                    const dirs = await api.getDirectorates({ isActive: 'true' }) as any;
                    setDirectorates(Array.isArray(dirs) ? dirs : (dirs?.data || []));
                } catch { /* yetki yoksa boş liste */ }

                if (editContext) {
                    setFormData({
                        findingType: editContext.findingType || 'BT',
                        controlId: editContext.controlId || (editContext.control?.id || ''),
                        description: editContext.description || '',
                        summary: editContext.summary || '',
                        gmy: editContext.gmy || '',
                        relatedDepartment: editContext.relatedDepartment || '',
                        directorateId: editContext.directorateId || (editContext.directorateRel?.id || ''),
                        responsiblePerson: editContext.responsiblePerson || '',
                        iletisimKisisi: editContext.iletisimKisisi || '',
                        status: editContext.status || 'IN_PROGRESS',
                        severity: editContext.severity || 'HIGH',
                        internalControlAssessment: editContext.internalControlAssessment || '',
                        currentStatusDetail: editContext.currentStatusDetail || '',
                        birimCevabi: editContext.birimCevabi || editContext.managementResponse || '',
                        targetResolutionDate: formatDateForInput(editContext.targetResolutionDate || editContext.targetClosureDate),
                        closedDate: formatDateForInput(editContext.closedDate),
                        testDate: formatDateForInput(editContext.testDate),
                        attachment: editContext.attachment || '',
                        assigneeId: editContext.assigneeId || (editContext.assignee?.id || ''),
                        firstControllerId: editContext.firstControllerId || editContext.firstController?.id || '',
                        secondControllerId: editContext.secondControllerId || editContext.secondController?.id || '',
                        sendEmail: editContext.sendEmail ?? false,
                    });
                    return;
                }

                // Auto-fill from context
                let initialControlId = '';
                let initialGMY = '';
                let initialDept = '';
                let initialDirectorateId = '';
                let initialResponsible = '';
                let initialAssigneeId = '';
                let initialContact = '';

                if (testContext) {
                    initialControlId = testContext.controlUID || '';
                    initialGMY = testContext.gmy || '';
                    initialDept = testContext.directorate || '';
                    initialResponsible = testContext.assignee || '';
                    const matchedUser = userList.find(u =>
                        `${u.firstName} ${u.lastName}`.trim() === testContext.assignee?.trim()
                    );
                    if (matchedUser) initialAssigneeId = matchedUser.id;
                } else if (prefillData) {
                    initialControlId = prefillData.controlId || '';
                    initialDirectorateId = prefillData.directorateId || '';
                    // Kontrol testinden açılan bulgu: GMY ve iletişim kişisi kontrolden gelir (değiştirilebilir).
                    const ctl = controlList.find(c => c.id === initialControlId);
                    initialGMY = ctl?.gmy || '';
                    initialContact = contactNameOf(ctl);
                } else if (controlContext) {
                    initialControlId = controlContext.id || '';
                    initialGMY = controlContext.gmy || '';
                    initialDept = controlContext.directorate || '';
                    if (controlContext.owner) {
                        initialResponsible = `${controlContext.owner.firstName || ''} ${controlContext.owner.lastName || ''}`.trim();
                        initialAssigneeId = controlContext.owner.id;
                    }
                }

                setFormData({
                    findingType: 'BT',
                    controlId: initialControlId,
                    description: '',
                    summary: '',
                    gmy: initialGMY,
                    relatedDepartment: initialDept,
                    directorateId: initialDirectorateId,
                    responsiblePerson: initialResponsible,
                    iletisimKisisi: initialContact || contactNameOf(controlList.find(c => c.id === initialControlId)),
                    status: 'IN_PROGRESS',
                    severity: '', // bilinçli seçim zorunlu
                    internalControlAssessment: '',
                    currentStatusDetail: 'Bulgu açıldı. Aksiyon planı bekleniyor.',
                    birimCevabi: '',
                    targetResolutionDate: '',
                    closedDate: '',
                    testDate: new Date().toISOString().split('T')[0],
                    attachment: '',
                    assigneeId: initialAssigneeId,
                    // Kontrol testinden açılan bulgu: varsayılan kontrolcüler kontrol testininkiler.
                    firstControllerId: (testContext as any)?.assigneeId || (testContext as any)?.assignee?.id || '',
                    secondControllerId: (testContext as any)?.secondControllerId || (testContext as any)?.secondController?.id || '',
                    sendEmail: true,
                });
            } catch (err) {
                console.error('Failed to load modal init data:', err);
            }
        };

        loadInitData();
    }, [isOpen, controlContext, testContext, editContext]);

    const handleControlChange = (selectedId: string) => {
        const sel = controls.find(c => c.id === selectedId);
        setFormData(prev => ({
            ...prev,
            controlId: selectedId,
            gmy: sel?.gmy || prev.gmy,
            iletisimKisisi: (() => {
                const u = sel?.contactPersonId ? users.find(x => x.id === sel.contactPersonId) : undefined;
                return u ? `${u.firstName} ${u.lastName}`.trim() : prev.iletisimKisisi;
            })(),
            relatedDepartment: sel?.directorate || prev.relatedDepartment,
            responsiblePerson: sel?.owner ? `${sel.owner.firstName || ''} ${sel.owner.lastName || ''}`.trim() : prev.responsiblePerson,
            assigneeId: sel?.owner?.id || prev.assigneeId,
        }));
    };

    const handleActionChange = (index: number, field: string, value: any) => {
        setActions(prev => {
            const copy = [...prev];
            copy[index] = { ...copy[index], [field]: value };
            return copy;
        });
    };

    const addAction = () => {
        setActions([...actions, { description: '', ownerId: '', responsibleDepartment: '', dueDate: '', attachments: [], notes: '' }]);
    };

    const removeAction = (index: number) => {
        if (actions.length === 1) {
            showToastError('Hata', 'En az 1 aksiyon tanımlanması zorunludur.');
            return;
        }
        setActions(actions.filter((_, i) => i !== index));
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();

        // Mandatory field validation
        if (!formData.description.trim()) {
            showToastError('Hata', 'Bulgu Metni girmek zorunludur.');
            return;
        }
        if (!formData.summary.trim()) {
            showToastError('Hata', 'Bulgu Özeti girmek zorunludur.');
            return;
        }
        if (!formData.directorateId) {
            showToastError('Hata', 'İlgili Direktörlük zorunludur.');
            return;
        }
        if (!formData.status) {
            showToastError('Hata', 'Bulgunun Durumu seçimi zorunludur.');
            return;
        }

        // Öngörülen Tamamlanma Tarihi artık bağlı aksiyonlardan hesaplanır — manuel
        // zorunluluk kontrolü kaldırıldı (Madde 4).

        if (!formData.severity) {
            showToastError('Hata', 'Önem derecesi seçilmelidir (KZ veya KD).');
            return;
        }

        // Actions validation for new findings
        if (!editContext) {
            if (actions.length === 0) {
                showToastError('Hata', 'En az 1 Düzeltici Aksiyon tanımlanması zorunludur.');
                return;
            }
            for (let i = 0; i < actions.length; i++) {
                const act = actions[i];
                if (!act.description.trim() || act.description.length < 30) {
                    showToastError('Hata', `${i + 1}. Aksiyon açıklaması en az 30 karakter olmalıdır.`);
                    return;
                }
                if (!act.ownerId) {
                    showToastError('Hata', `${i + 1}. Aksiyon sorumlusu seçilmelidir.`);
                    return;
                }
                if (!act.dueDate) {
                    showToastError('Hata', `${i + 1}. Aksiyon hedef tamamlanma tarihi girilmelidir.`);
                    return;
                }
            }
        }

        setLoading(true);
        try {
            // controlId: yalnızca geçerli bir cuid ise gönder (dropdown'daki kontrollerle eşleşmeli)
            const resolvedControlId = formData.controlId
                ? (controls.find(c => c.id === formData.controlId)?.id
                    ?? controls.find(c => (c as any).controlId === formData.controlId)?.id
                    ?? null)
                : null;

            const payload: any = {
                ...formData,
                controlId: resolvedControlId,
            };
            // Kapanış tarihi ve durum alanları sunucu tarafından türetilir; istemciden gönderilmez.
            delete payload.closedDate;
            // Yeni bulguda boş kontrolcü gönderilmez (backend kontrol noktasındakini kullanır).
            if (!editContext) {
                if (!payload.firstControllerId) delete payload.firstControllerId;
                if (!payload.secondControllerId) delete payload.secondControllerId;
            }

            if (!editContext) {
                // Yalnızca YENİ bulgu oluştururken source/impact ata — düzenlemede orijinal değerler korunur
                const fromControlTest = !!(testContext?.id || prefillData?.controlTestId);
                payload.controlTestId = testContext?.id || prefillData?.controlTestId || null;
                payload.testRecordId = testContext?.id || null;
                payload.source = fromControlTest ? 'CONTROL_TEST' : 'INTERNAL_AUDIT';
                payload.impact = 'Kontrol testi veya iç denetim sırasında sapma tespit edilmiştir.';
                payload.actions = actions;
            }

            if (editContext) {
                const updated = await api.updateFinding(editContext.id, payload) as any;
                showToastSuccess('Başarılı', `${updated.findingId} numaralı bulgu güncellendi.`);
                onSuccess(updated);
            } else {
                const created = await api.createFinding(payload) as any;
                showToastSuccess('Başarılı', `${created.findingId} numaralı bulgu oluşturuldu.`);
                onSuccess(created);
            }
            onClose();
        } catch (err: any) {
            console.error('Failed to save finding:', err);
            showToastError('Hata', err.message || 'Bulgu kaydedilirken hata oluştu.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Modal
            open={isOpen}
            onClose={onClose}
            title={editContext ? 'Bulgu Düzenle' : 'Bulgu Oluştur'}
            description={editContext ? 'Bulgu kaydını IKS formatında güncelleyin' : 'IKS standardında kurumsal bulgu kaydını oluşturun'}
            size="xl"
            footer={
                <div className="flex gap-2">
                    <Button variant="outline" onClick={onClose} disabled={loading}>İptal</Button>
                    <Button variant="primary" onClick={handleSave} loading={loading}>
                        {editContext ? 'Değişiklikleri Kaydet' : 'Bulguyu Kaydet'}
                    </Button>
                </div>
            }
        >
            <form className="space-y-5 text-slate-800">

                {/* ── Section 1: Zorunlu Alanlar (IKS) ── */}
                <div className="bg-red-50/60 p-4 rounded-xl border border-red-100 space-y-4">
                    <h4 className="text-xs font-black text-red-500 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-red-500 inline-block"></span>
                        Zorunlu Alanlar (IKS)
                    </h4>

                    {/* Bulgu Türü */}
                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1.5 uppercase">Bulgu Türü *</label>
                        <div className="grid grid-cols-2 gap-2">
                            {findingTypeOptions.map(opt => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => setFormData({ ...formData, findingType: opt.value })}
                                    className={`py-2.5 px-3 rounded-lg border text-xs font-semibold text-left transition-all ${
                                        formData.findingType === opt.value
                                            ? 'border-blue-500 bg-blue-50 text-blue-700 ring-1 ring-blue-500'
                                            : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <span className="font-black mr-1">{opt.value}</span> — {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Bulgu Metni */}
                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1.5 uppercase">Bulgu Metni *</label>
                        <textarea
                            required
                            value={formData.description}
                            onChange={e => setFormData({ ...formData, description: e.target.value })}
                            rows={3}
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none resize-none bg-white"
                            placeholder="Gözlemlenen eksikliği, test adımlarını ve etkisini detaylandırın..."
                        />
                    </div>

                    {/* Bulgu Özeti */}
                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1.5 uppercase">Bulgu Özeti *</label>
                        <input
                            type="text"
                            required
                            value={formData.summary}
                            onChange={e => setFormData({ ...formData, summary: e.target.value })}
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none bg-white"
                            placeholder="Tek cümlelik bulgu özeti..."
                        />
                    </div>

                    {/* İlgili Direktörlük + Bulgunun Durumu */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1.5 uppercase">İlgili Direktörlük *</label>
                            <select
                                required
                                value={formData.directorateId}
                                onChange={e => {
                                    const dir = directorates.find(d => d.id === e.target.value);
                                    setFormData({ ...formData, directorateId: e.target.value, relatedDepartment: dir?.name || '' });
                                }}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/20 outline-none bg-white"
                            >
                                <option value="">Seçiniz...</option>
                                {directorates.map(d => (
                                    <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="cf-status" className="block text-xs font-bold text-slate-600 mb-1.5 uppercase">Bulgunun Durumu *</label>
                            {editContext ? (
                                <select
                                    id="cf-status"
                                    value={formData.status}
                                    onChange={e => setFormData({ ...formData, status: e.target.value })}
                                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 outline-none font-semibold"
                                >
                                    {statusOptions.map(opt => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </select>
                            ) : (
                                <>
                                    <input id="cf-status" readOnly value="Devam Ediyor"
                                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-600 outline-none font-semibold" />
                                    <p className="text-[10px] text-slate-400 mt-1">Yeni bulgu açık başlar; kapanış, kapanış değerlendirmesiyle yapılır.</p>
                                </>
                            )}
                        </div>
                    </div>
                    {/* Önem Derecesi — zorunlu alan, zorunlu bölümde */}
                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Önem Derecesi <span className="text-red-500">*</span></label>
                        <div className="grid grid-cols-2 gap-2">
                            {severityOptions.map(sev => (
                                <button
                                    key={sev.value}
                                    type="button"
                                    onClick={() => setFormData({ ...formData, severity: sev.value })}
                                    className={`py-2 rounded-lg border text-center transition-all ${
                                        formData.severity === sev.value
                                            ? `${sev.color} ring-1`
                                            : 'border-slate-200 text-slate-400 bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <p className="text-sm font-black">{sev.label}</p>
                                    <p className="text-[10px] font-medium mt-0.5 opacity-80">{sev.sublabel}</p>
                                </button>
                            ))}
                        </div>
                    </div>

                </div>

                {/* ── Section 2: İsteğe Bağlı Alanlar ── */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-slate-400 inline-block"></span>
                        İsteğe Bağlı Alanlar
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* İlgili Kontrol */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">İlgili Kontrol</label>
                            <select
                                value={formData.controlId}
                                onChange={e => handleControlChange(e.target.value)}
                                disabled={!!controlContext || !!testContext}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/10 outline-none disabled:bg-slate-100 disabled:text-slate-500"
                            >
                                <option value="">Seçiniz...</option>
                                {controls.map(c => (
                                    <option key={c.id} value={c.id}>{c.controlId} — {c.name}</option>
                                ))}
                            </select>
                        </div>

                        {/* Birinci / ikinci kontrolcü (maker-checker) */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">1. Kontrolcü</label>
                            <select value={formData.firstControllerId} onChange={e => setFormData({ ...formData, firstControllerId: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/10 outline-none">
                                <option value="">{editContext ? 'Seçiniz...' : 'Kontrol noktasındaki (varsayılan)'}</option>
                                {users.map(u => <option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">2. Kontrolcü (onaylayan)</label>
                            <select value={formData.secondControllerId} onChange={e => setFormData({ ...formData, secondControllerId: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/10 outline-none">
                                <option value="">{editContext ? 'Seçiniz...' : 'Kontrol noktasındaki (varsayılan)'}</option>
                                {approvers.filter(u => u.id !== formData.firstControllerId).map(u => <option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}
                            </select>
                            <p className="mt-1 text-[10px] text-slate-400">Aksiyon ve takip çalışmaları bu kontrolcüleri devralır; her birinde değiştirilebilir.</p>
                        </div>

                        {/* Atanan Sorumlu */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Atanan Sorumlu</label>
                            <select
                                value={formData.assigneeId}
                                onChange={e => setFormData({ ...formData, assigneeId: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/10 outline-none"
                            >
                                <option value="">Seçiniz...</option>
                                {users.map(u => (
                                    <option key={u.id} value={u.id}>{u.firstName} {u.lastName} ({u.department || 'Genel'})</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* İlgili GMY */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">İlgili GMY</label>
                            <input
                                type="text"
                                value={formData.gmy}
                                onChange={e => setFormData({ ...formData, gmy: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none bg-white"
                                placeholder="Örn: Teknoloji GMY..."
                            />
                        </div>

                        {/* İletişim Kişisi */}
                        <div>
                            <label htmlFor="cf-contact" className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">İletişim Kişisi</label>
                            <input
                                id="cf-contact"
                                type="text"
                                maxLength={200}
                                value={formData.iletisimKisisi}
                                onChange={e => setFormData({ ...formData, iletisimKisisi: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none bg-white"
                                placeholder="İsim Soyisim..."
                            />
                        </div>
                    </div>

                    {/* Dates Row */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Bulgu Test Tarihi</label>
                            <input
                                type="date"
                                value={formData.testDate}
                                onChange={e => setFormData({ ...formData, testDate: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none bg-white"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Öngörülen Tamamlanma</label>
                            <input
                                type="date"
                                value={formData.targetResolutionDate}
                                readOnly
                                disabled
                                title="Bu tarih bağlı aksiyonların hedef tamamlanma tarihlerinden otomatik hesaplanır."
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg outline-none bg-slate-50 text-slate-500 cursor-not-allowed"
                            />
                            <p className="text-[10px] text-slate-400 mt-1">Aksiyonların hedef tarihinden otomatik hesaplanır.</p>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">
                                Bulgu Kapanma Tarihi (Otomatik)
                            </label>
                            <input
                                type="date"
                                value={formData.closedDate}
                                readOnly
                                disabled
                                className={`w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none bg-white bg-slate-50 text-slate-500`}
                            />
                        </div>
                    </div>

                    {/* Assessments */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">İç Kontrol Değerlendirmesi</label>
                            <textarea
                                value={formData.internalControlAssessment}
                                onChange={e => setFormData({ ...formData, internalControlAssessment: e.target.value })}
                                rows={2}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none resize-none bg-white"
                                placeholder="Risk ve etki değerlendirmesi..."
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Bulgunun Güncel Durumu</label>
                            <textarea
                                value={formData.currentStatusDetail}
                                onChange={e => setFormData({ ...formData, currentStatusDetail: e.target.value })}
                                rows={2}
                                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none resize-none bg-white"
                                placeholder="Takip ve kapatılma süreci..."
                            />
                        </div>
                    </div>
                </div>

                {/* ── Section 3: Birim Cevabı (İş Birimi Tarafından) ── */}
                <div className="bg-blue-50/40 p-4 rounded-xl border border-blue-100 space-y-4">
                    <h4 className="text-xs font-black text-blue-600 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-500 inline-block"></span>
                        Birimden Alınan Bilgi (denetçi girer)
                    </h4>

                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase">Birim Cevabı</label>
                        <textarea
                            value={formData.birimCevabi}
                            onChange={e => setFormData({ ...formData, birimCevabi: e.target.value })}
                            rows={2}
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/10 outline-none resize-none bg-white"
                            placeholder="Bulguya maruz kalan iş biriminin aksiyon planı ve görüşü..."
                        />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                        <div>
                            {/* Eski serbest metin "Dosya Eki" alanı gerçek yükleme değildi; kanıt dosyaları bulgu
                                kaydedildikten sonra bulgu detayındaki Ekler sekmesinden yüklenir (eski değer korunur). */}
                            <p className="text-xs font-bold text-slate-500 mb-1.5 uppercase">Dosya Eki</p>
                            <p className="text-xs text-slate-500">
                                Kanıt dosyalarını bulgu kaydedildikten sonra bulgu detayındaki <span className="font-semibold">Ekler</span> sekmesinden yükleyin.
                                {formData.attachment && <span className="block mt-1 text-slate-400">Önceki not: {formData.attachment}</span>}
                            </p>
                        </div>
                        <div className="flex items-center mt-5">
                            <label className="flex items-center gap-3 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={formData.sendEmail}
                                    onChange={e => setFormData({ ...formData, sendEmail: e.target.checked })}
                                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                />
                                <div>
                                    <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">📧 Mail Gönderilsin Mi</span>
                                    <p className="text-[10px] text-slate-400 font-medium">Sorumlu kişiye bildirim gönder</p>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>

                {/* ── Section 4: Düzeltici Aksiyonlar (Zorunlu) ── */}
                {!editContext && (
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
                        <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                            <h4 className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-slate-600 inline-block"></span>
                                Düzeltici Aksiyon Planı (En az 1 Adet Zorunlu)
                            </h4>
                            <button
                                type="button"
                                onClick={addAction}
                                className="px-3 py-1 bg-slate-800 hover:bg-slate-900 text-white rounded text-xs font-semibold transition-all flex items-center gap-1.5"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                Aksiyon Ekle
                            </button>
                        </div>

                        {actions.map((act, index) => (
                            <div key={index} className="p-4 bg-white rounded-lg border border-slate-200 relative space-y-4 shadow-sm">
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-slate-500 uppercase">
                                        #{(index + 1).toString().padStart(2, '0')} Aksiyon Detayı
                                    </span>
                                    {actions.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removeAction(index)}
                                            className="text-xs text-rose-500 hover:text-rose-700 font-semibold flex items-center gap-1"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                            </svg>
                                            Sil
                                        </button>
                                    )}
                                </div>

                                {/* Aksiyon Açıklaması */}
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-500 mb-1 uppercase">Aksiyon Açıklaması *</label>
                                    <textarea
                                        value={act.description}
                                        onChange={e => handleActionChange(index, 'description', e.target.value)}
                                        rows={2}
                                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-500/20 focus:border-slate-500 outline-none resize-none bg-white"
                                        placeholder="Yapılacak somut adımı, kapsamı ve nihai çıktıyı açıklayınız (min. 30 karakter)..."
                                    />
                                    <p className="text-[10px] text-right font-medium text-slate-400 mt-0.5">
                                        {act.description.length}/30 karakter
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {/* Aksiyon Sahibi */}
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-500 mb-1 uppercase">Aksiyon Sorumlusu *</label>
                                        <select
                                            value={act.ownerId}
                                            onChange={e => {
                                                const selectedUser = users.find(u => u.id === e.target.value);
                                                handleActionChange(index, 'ownerId', e.target.value);
                                                if (selectedUser?.department) {
                                                    handleActionChange(index, 'responsibleDepartment', selectedUser.department);
                                                }
                                            }}
                                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-slate-500/20 outline-none cursor-pointer"
                                        >
                                            <option value="">Sorumlu Seçiniz...</option>
                                            {users.map(u => (
                                                <option key={u.id} value={u.id}>
                                                    {u.firstName} {u.lastName} ({u.department || 'Genel'})
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {/* Sorumlu Departman */}
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-500 mb-1 uppercase">Sorumlu Birim / Departman</label>
                                        <input
                                            type="text"
                                            value={act.responsibleDepartment}
                                            onChange={e => handleActionChange(index, 'responsibleDepartment', e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-500/20 outline-none bg-white"
                                            placeholder="Örn: Altyapı Yönetimi..."
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {/* Hedef Tarih */}
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-500 mb-1 uppercase">Hedef Tamamlanma Tarihi *</label>
                                        <input
                                            type="date"
                                            value={act.dueDate}
                                            onChange={e => handleActionChange(index, 'dueDate', e.target.value)}
                                            min={new Date().toISOString().split('T')[0]}
                                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-500/20 outline-none bg-white"
                                        />
                                    </div>

                                    {/* Ekler — dosya yükleme */}
                                    <FileUpload
                                        label="Ekler"
                                        compact
                                        attachments={act.attachments ?? []}
                                        onUpload={(meta) => handleActionChange(index, 'attachments', [...(act.attachments ?? []), meta])}
                                        onRemove={(_att, ai) => handleActionChange(index, 'attachments', (act.attachments ?? []).filter((_: any, j: number) => j !== ai))}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </form>
        </Modal>
    );
}

export default CreateFindingModal;
