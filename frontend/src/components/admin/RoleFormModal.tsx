'use client';

import { useState } from 'react';
import api, { ApiError } from '@/lib/api';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';

/**
 * Özel rol oluşturma / yeniden adlandırma. Özel rol bir yerleşik temel role dayanır: rol adına bakan
 * kurallarda (ör. "yalnız denetçi yazabilir") temel rolü gibi davranır; izinler ayrıca ayarlanır.
 * Sistem Yöneticisi temel rol olamaz (backend: common/roles/effective-role.ts).
 */
export const CUSTOM_ROLE_BASE_OPTIONS: { value: string; label: string; hint: string }[] = [
    { value: 'RISK_CONTROL_MANAGER', label: 'Risk ve İK Yöneticisi', hint: 'Onaylar, silme kararları, risk ve kontrol yönetimi' },
    { value: 'AUDITOR', label: 'Denetçi', hint: 'Kontrol testi, bulgu ve aksiyon oluşturma' },
    { value: 'AUDITEE', label: 'Denetlenen Birim', hint: 'Kendi birimi ve kendine atanan işler' },
    { value: 'RISK_ANALYST', label: 'Risk Analisti', hint: 'Risk envanteri ve simülasyon' },
];

interface BaseRoleRow { name: string; permissions: string[] }

export function RoleFormModal({ mode, roles, role, onClose, onSaved }: {
    mode: 'create' | 'rename';
    roles: BaseRoleRow[];
    role?: { id: string; description?: string | null };
    onClose: () => void;
    onSaved: (saved: { id: string; autoAdded?: string[] }) => void;
}) {
    const { error: showError } = useToast();
    const [label, setLabel] = useState(mode === 'rename' ? (role?.description ?? '') : '');
    const [baseRole, setBaseRole] = useState('AUDITOR');
    const [busy, setBusy] = useState(false);
    const trimmed = label.trim();

    const submit = async () => {
        setBusy(true);
        try {
            if (mode === 'create') {
                // İzinler temel rolden kopyalanır; sonra matris ekranında daraltılıp genişletilir.
                const basePerms = roles.find(r => r.name === baseRole)?.permissions ?? [];
                const saved = await api.request<{ id: string; autoAdded?: string[] }>('/admin/roles', {
                    method: 'POST', body: { label: trimmed, baseRole, permissions: basePerms.filter(p => p !== '*') },
                });
                onSaved(saved);
            } else if (role) {
                const saved = await api.request<{ id: string }>(`/admin/roles/${role.id}`, { method: 'PUT', body: { label: trimmed } });
                onSaved(saved);
            }
        } catch (e) {
            showError('Kaydedilemedi', e instanceof ApiError ? e.message : 'Rol kaydedilemedi.');
        } finally { setBusy(false); }
    };

    return (
        <Modal open onClose={onClose} size="md"
            title={mode === 'create' ? 'Yeni özel rol' : 'Rolü yeniden adlandır'}
            description={mode === 'create' ? 'Özel rol, seçtiğiniz temel rolün kurallarıyla çalışır; izinleri temel rolden kopyalanır ve sonra ayarlanabilir.' : undefined}
            footer={<div className="flex w-full justify-end gap-2">
                <Button variant="secondary" onClick={onClose} disabled={busy}>İptal</Button>
                <Button variant="primary" onClick={submit} loading={busy} disabled={trimmed.length < 2} data-testid="role-form-submit">
                    {mode === 'create' ? 'Oluştur' : 'Kaydet'}
                </Button>
            </div>}>
            <div className="space-y-4">
                <div>
                    <label htmlFor="role-label" className="mb-1 block text-sm font-medium text-slate-700">Rol adı</label>
                    <input id="role-label" value={label} maxLength={60} autoFocus onChange={e => setLabel(e.target.value)}
                        placeholder="Örn. BT Denetçisi" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                {mode === 'create' && (
                    <fieldset>
                        <legend className="mb-1 text-sm font-medium text-slate-700">Temel rol</legend>
                        <div className="space-y-2">
                            {CUSTOM_ROLE_BASE_OPTIONS.map(o => (
                                <label key={o.value} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 ${baseRole === o.value ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:border-slate-300'}`}>
                                    <input type="radio" name="baseRole" value={o.value} checked={baseRole === o.value} onChange={() => setBaseRole(o.value)} className="mt-1" />
                                    <span>
                                        <span className="block text-sm font-medium text-slate-800">{o.label}</span>
                                        <span className="block text-xs text-slate-500">{o.hint}</span>
                                    </span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                )}
            </div>
        </Modal>
    );
}
