'use client';

import { useState } from 'react';
import api from '@/lib/api';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { DeletionApproversNote } from './DeletionApproversNote';

/**
 * Toplu kontrol testi silme talebi (kullanıcı kararı 2026-12-04: "seçilileri / tümünü sil", toplu talep + toplu onay).
 * Testler hemen silinmez; tek gerekçeyle yönetici onayına gider. `loadIds` "tümü" için filtredeki tüm kimlikleri toplar.
 */
export function BulkTestDeletionModal({ title, count, loadIds, onClose, onDone }: {
    title: string; count: number; loadIds: () => Promise<string[]>; onClose: () => void; onDone: () => void;
}) {
    const { success, error: showError } = useToast();
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        setBusy(true);
        try {
            const ids = await loadIds();
            if (!ids.length) { showError('Talep oluşturulamadı', 'Silinecek test bulunamadı.'); return; }
            const r = await api.requestBulkTestDeletion(ids, reason.trim());
            success('Silme talepleri gönderildi', r.skipped ? `${r.message} ${r.skipped} test atlandı (zaten talepli, silinmiş veya erişiminiz dışında).` : r.message);
            onDone();
        } catch (e) {
            showError('Talep oluşturulamadı', (e as Error).message);
        } finally { setBusy(false); }
    };

    return (
        <Modal open onClose={() => !busy && onClose()} size="md" title={title}
            description={`${count} kontrol testi için silme talebi açılır. Testler hemen silinmez: talepler yönetici onayına gider (Talepler & Onaylar), onaylanana kadar mevcut haliyle kalır. Talebi siz onaylayamazsınız. Zaten talebi olan testler atlanır.`}
            footer={<div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Vazgeç</Button>
                <Button variant="danger" size="sm" loading={busy} disabled={!reason.trim() || count === 0} onClick={submit} data-testid="bulk-test-delete-submit">Silme talebi gönder ({count})</Button>
            </div>}>
            <DeletionApproversNote />
            <label htmlFor="bulk-del-reason" className="block text-xs font-semibold text-slate-600 mb-1">Silme gerekçesi *</label>
            <textarea id="bulk-del-reason" value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={2000} autoFocus
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </Modal>
    );
}
