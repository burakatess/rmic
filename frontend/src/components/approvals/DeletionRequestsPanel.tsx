'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import type { DeletionRequestRow } from '@/types/workflow';

const TYPE_LABEL: Record<DeletionRequestRow['type'], string> = {
    CONTROL: 'Kontrol', CONTROL_TEST: 'Kontrol Testi', PERIOD_CONTROL: 'Dönem Kontrolü', FINDING: 'Bulgu', ACTION: 'Aksiyon Planı', FOLLOW_UP: 'Takip Çalışması',
    RISK: 'Risk (Risk Envanteri)', RISK_CONTROL: 'Kontrol (Kontrol Alanı)', RISK_ACTION: 'Aksiyon (Aksiyon Tablosu)',
};

const CONSEQUENCE: Record<DeletionRequestRow['type'], string> = {
    CONTROL: 'Kontrol "Silindi" olarak işaretlenir ve envanterden düşer; altındaki tüm testler (durumu ne olursa olsun) ve dönem kontrolleri iptal edilir, plan taslağı ve risk eşleştirmeleri kaldırılır. Kayıt denetim için korunur.',
    FINDING: 'Bulgu "İptal" olarak işaretlenir; bağlı açık aksiyon ve takip çalışmaları da iptal edilir. Kayıtlar denetim için korunur.',
    ACTION: 'Aksiyon planı "Silindi" olarak işaretlenir; takip çalışmaları da iptal edilir. Kayıt denetim için korunur.',
    FOLLOW_UP: 'Takip çalışması "Silindi" olarak işaretlenir. Kayıt denetim için korunur.',
    CONTROL_TEST: 'Kontrol testi silinir ve listelerden düşer. Kayıt denetim için korunur.',
    PERIOD_CONTROL: 'Dönem kontrolü kapsamdan çıkarılır; başlamamış testleri iptal edilir. Kayıt denetim için korunur.',
    RISK: 'Risk "Silindi" olarak işaretlenir ve Risk Envanteri, raporlar ve simülasyondan düşer; kontrol, regülasyon, Kontrol Alanı ve Aksiyon Tablosu bağları kaldırılır. Kayıt ve değerlendirme geçmişi denetim için korunur.',
    RISK_CONTROL: 'Kontrol Alanı kaydı "Silindi" olarak işaretlenir ve listelerden düşer. Kayıt denetim için korunur.',
    RISK_ACTION: 'Aksiyon Tablosu kaydı "Silindi" olarak işaretlenir ve listelerden düşer. Kayıt denetim için korunur.',
};

/** Yönetici onayı bekleyen silme talepleri (kontrol, kontrol testi, dönem kontrolü, bulgu, aksiyon planı, takip ve Risk Yönetimi kayıtları). Talep eden kendi talebine karar veremez. */
export function DeletionRequestsPanel({ onCountChange }: { onCountChange?: (n: number) => void }) {
    const { success, error: showError } = useToast();
    const [rows, setRows] = useState<DeletionRequestRow[] | null>(null);
    const [rejecting, setRejecting] = useState<DeletionRequestRow | null>(null);
    // Silme onayı tek tıkla uygulanıyordu; sonucu (bağlı kayıtların iptali) gösteren teyit penceresi.
    const [confirming, setConfirming] = useState<DeletionRequestRow | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    // Kontrol testi talepleri toplu karar (kullanıcı kararı 2026-12-04): seçim yalnız karar verilebilir test taleplerinde.
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [bulk, setBulk] = useState<null | 'approve' | 'reject'>(null);

    const load = useCallback(() => {
        api.getDeletionRequests().then(r => { setRows(r); onCountChange?.(r.filter(x => x.canDecide).length); }).catch(() => setRows([]));
    }, [onCountChange]);
    useEffect(() => { load(); }, [load]);

    const withdraw = async (r: DeletionRequestRow) => {
        setBusy(r.id);
        try {
            await api.withdrawDeletion(r.type, r.id);
            success('Geri çekildi', `${r.code} silme talebi geri çekildi; kayıt mevcut haliyle kaldı.`);
            load();
        } catch (e) {
            showError('Geri çekilemedi', (e as Error).message);
        } finally { setBusy(null); }
    };

    const decide = async (r: DeletionRequestRow, approve: boolean, why?: string) => {
        setBusy(r.id);
        try {
            await api.decideDeletion(r.type, r.id, approve, why);
            success(approve ? 'Silme onaylandı' : 'Talep reddedildi', approve ? `${r.code} silindi (kayıt tarihçe için korunur).` : `${r.code} mevcut haliyle kaldı.`);
            setRejecting(null); setConfirming(null); setReason('');
            load();
        } catch (e) {
            showError('İşlem yapılamadı', (e as Error).message);
        } finally { setBusy(null); }
    };

    const bulkCandidates = (rows ?? []).filter(r => r.type === 'CONTROL_TEST' && r.canDecide);
    const pickedIds = bulkCandidates.filter(r => picked.has(r.id)).map(r => r.id);
    const togglePick = (id: string) => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const decideBulk = async (approve: boolean, why?: string) => {
        setBusy('bulk');
        try {
            const r = await api.decideBulkTestDeletion(pickedIds, approve, why);
            const own = r.skippedOwn ? ` Kendi talebiniz olan ${r.skippedOwn} kayıt atlandı.` : '';
            success(approve ? 'Silme onaylandı' : 'Talepler reddedildi', approve ? `${r.deleted ?? 0} kontrol testi silindi (kayıtlar tarihçe için korunur).${own}` : `${r.rejected ?? 0} test mevcut haliyle kaldı.${own}`);
            setBulk(null); setReason(''); setPicked(new Set());
            load();
        } catch (e) {
            showError('İşlem yapılamadı', (e as Error).message);
        } finally { setBusy(null); }
    };

    if (!rows) return <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />;
    if (rows.length === 0) return <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-xl p-6 text-center">Bekleyen silme talebi yok.</p>;
    return (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden" data-testid="deletion-requests">
            {bulkCandidates.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs" data-testid="bulk-test-decision-bar">
                    <span className="font-semibold text-slate-700">Kontrol testi talepleri: {bulkCandidates.length}</span>
                    <button type="button" className="text-blue-700 underline" onClick={() => setPicked(pickedIds.length === bulkCandidates.length ? new Set() : new Set(bulkCandidates.map(r => r.id)))}>
                        {pickedIds.length === bulkCandidates.length ? 'Seçimi temizle' : 'Tümünü seç'}
                    </button>
                    <span className="text-slate-500">{pickedIds.length} seçili</span>
                    <span className="flex-1" />
                    <Button size="sm" variant="danger" disabled={!pickedIds.length || !!busy} onClick={() => setBulk('approve')}>Seçilileri onayla ({pickedIds.length})</Button>
                    <Button size="sm" variant="outline" disabled={!pickedIds.length || !!busy} onClick={() => { setReason(''); setBulk('reject'); }}>Seçilileri reddet</Button>
                </div>
            )}
            <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>{bulkCandidates.length > 1 && <th className="w-8 px-2 py-2.5" />}<th className="px-4 py-2.5">Kayıt</th><th className="px-4 py-2.5">Gerekçe</th><th className="px-4 py-2.5">Talep Eden</th><th className="px-4 py-2.5">Karar Verebilecek</th><th className="px-4 py-2.5">Tarih</th><th className="px-4 py-2.5" /></tr>
                </thead>
                <tbody>
                    {rows.map(r => (
                        <tr key={`${r.type}:${r.id}`} className="border-t border-slate-100 align-top">
                            {bulkCandidates.length > 1 && <td className="px-2 py-3 text-center">
                                {r.type === 'CONTROL_TEST' && r.canDecide && <input type="checkbox" aria-label={`${r.code} seç`} checked={picked.has(r.id)} onChange={() => togglePick(r.id)} className="w-4 h-4" />}
                            </td>}
                            <td className="px-4 py-3">
                                <span className="text-[10.5px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5">{TYPE_LABEL[r.type]}</span>
                                <Link href={r.href} className="block font-mono font-semibold text-blue-700 hover:underline mt-1">{r.code}</Link>
                                <span className="text-slate-600">{r.title}</span>
                            </td>
                            <td className="px-4 py-3 text-slate-700 max-w-[320px]">{r.reason || '—'}</td>
                            <td className="px-4 py-3">{r.requestedBy?.name ?? '—'}</td>
                            <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px]">{r.approvers?.length ? r.approvers.map(a => a.name).join(', ') : 'Yönetici rolündeki kişiler'}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{new Date(r.requestedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                            <td className="px-4 py-3">
                                {r.canDecide ? (
                                    <div className="flex gap-2 justify-end">
                                        <Button size="sm" variant="danger" loading={busy === r.id} onClick={() => setConfirming(r)}>Silmeyi Onayla</Button>
                                        <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => { setReason(''); setRejecting(r); }}>Reddet</Button>
                                    </div>
                                ) : r.canWithdraw ? (
                                    <div className="flex flex-col items-end gap-1">
                                        <span className="text-xs text-slate-500">Talebiniz yönetici kararını bekliyor</span>
                                        <Button size="sm" variant="outline" loading={busy === r.id} onClick={() => withdraw(r)}>Geri Çek</Button>
                                    </div>
                                ) : <span className="text-xs text-slate-500">Başka bir yöneticinin kararını bekliyor</span>}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <Modal open={!!confirming} onClose={() => !busy && setConfirming(null)} size="md" title={confirming ? `${confirming.code}: Silmeyi Onayla` : ''}
                description={confirming ? CONSEQUENCE[confirming.type] : ''}
                footer={<div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setConfirming(null)} disabled={!!busy}>Vazgeç</Button>
                    <Button variant="danger" size="sm" loading={!!busy} onClick={() => confirming && decide(confirming, true)}>Silmeyi Onayla</Button>
                </div>}>
                {confirming?.reason && <p className="text-sm text-slate-700"><span className="font-semibold">Talep gerekçesi:</span> {confirming.reason}</p>}
            </Modal>
            <Modal open={bulk === 'approve'} onClose={() => !busy && setBulk(null)} size="md" title={`${pickedIds.length} kontrol testi: Silmeyi Onayla`}
                description={`${CONSEQUENCE.CONTROL_TEST} Seçili ${pickedIds.length} talep tek işlemde onaylanır; kendi talepleriniz atlanır.`}
                footer={<div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setBulk(null)} disabled={!!busy}>Vazgeç</Button>
                    <Button variant="danger" size="sm" loading={busy === 'bulk'} onClick={() => decideBulk(true)} data-testid="bulk-approve-confirm">Silmeyi Onayla ({pickedIds.length})</Button>
                </div>}>
                <ul className="max-h-40 overflow-auto text-xs text-slate-700 space-y-0.5">
                    {bulkCandidates.filter(r => picked.has(r.id)).map(r => <li key={r.id}><b className="font-mono">{r.code}</b> — {r.reason || '—'}</li>)}
                </ul>
            </Modal>
            <Modal open={bulk === 'reject'} onClose={() => !busy && setBulk(null)} size="md" title={`${pickedIds.length} kontrol testi: Silme Taleplerini Reddet`} description="Gerekçe talep edenlere iletilir ve testler mevcut haliyle kalır."
                footer={<div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setBulk(null)}>Vazgeç</Button>
                    <Button variant="primary" size="sm" disabled={!reason.trim()} loading={busy === 'bulk'} onClick={() => decideBulk(false, reason.trim())}>Reddet</Button>
                </div>}>
                <label htmlFor="del-bulk-reject" className="block text-xs font-semibold text-slate-600 mb-1">Ret Gerekçesi *</label>
                <textarea id="del-bulk-reject" value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={2000} autoFocus className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </Modal>
            <Modal open={!!rejecting} onClose={() => !busy && setRejecting(null)} size="md" title={rejecting ? `${rejecting.code}: Silme Talebini Reddet` : ''} description="Gerekçe talep edene iletilir ve kayıt mevcut haliyle kalır."
                footer={<div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setRejecting(null)}>Vazgeç</Button>
                    <Button variant="primary" size="sm" disabled={!reason.trim()} loading={!!busy} onClick={() => rejecting && decide(rejecting, false, reason.trim())}>Reddet</Button>
                </div>}>
                <label htmlFor="del-reject" className="block text-xs font-semibold text-slate-600 mb-1">Ret Gerekçesi *</label>
                <textarea id="del-reject" value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={2000} autoFocus className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </Modal>
        </div>
    );
}
