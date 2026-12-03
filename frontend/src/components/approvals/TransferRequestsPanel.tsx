'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api, { ApiError } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { ErrorState, LoadingState, EmptyState } from '@/components/ui';

/**
 * Talepler & Onaylar → "Envantere Aktarım": simülasyondan Risk Envanteri'ne aktarım talepleri.
 * Önceden yalnız Risk Simülasyonu sayfasında listeleniyordu; onay yetkisi (risk:sim:transfer) olan
 * kullanıcı onayına düşen talebi burada da görür. Karar, ayrıntılı farkın görüldüğü çalışma alanında verilir.
 */
interface TransferRequestRow {
    id: string;
    requestNo: string;
    simulationId: string | null;
    simulationLabel: string;
    scenarioIds: string[];
    requestedAt: string;
    requestedBy: { id: string; firstName: string; lastName: string };
}

export function TransferRequestsPanel({ onCountChange }: { onCountChange?: (n: number) => void }) {
    const { user } = useAuth();
    const [rows, setRows] = useState<TransferRequestRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res = (await api.listTransferRequests('PENDING')) as TransferRequestRow[];
            const list = Array.isArray(res) ? res : [];
            setRows(list);
            setError(null);
            onCountChange?.(list.filter(r => r.requestedBy?.id !== user?.id).length);
        } catch (e) {
            setError(e instanceof ApiError ? e.message : 'Aktarım talepleri yüklenemedi.');
        }
    }, [onCountChange, user?.id]);
    useEffect(() => { load(); }, [load]);

    if (error) return <ErrorState title="Yüklenemedi" description={error} onRetry={load} />;
    if (!rows) return <LoadingState message="Aktarım talepleri yükleniyor..." />;
    if (rows.length === 0) return <EmptyState title="Bekleyen aktarım talebi yok" description="Simülasyondan envantere aktarım için onay bekleyen talep bulunmuyor." />;

    return (
        <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white" data-testid="transfer-requests-panel">
            <ul className="divide-y divide-slate-100 text-sm">
                {rows.map(r => {
                    const mine = r.requestedBy?.id === user?.id;
                    return (
                        <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                            <span className="font-mono font-semibold text-slate-900">{r.requestNo}</span>
                            <span className="min-w-0 flex-1 truncate text-slate-700">{r.simulationLabel} · {r.scenarioIds.length} risk</span>
                            <span className="text-slate-500">{r.requestedBy.firstName} {r.requestedBy.lastName} · {new Date(r.requestedAt).toLocaleDateString('tr-TR')}</span>
                            {mine
                                ? <span className="text-xs text-slate-400">Sizin talebiniz — başka bir yetkili onaylar</span>
                                : r.simulationId && (
                                    <Link href={`/risks/simulation/workspace/${r.simulationId}?tab=transfer`} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
                                        İncele ve karar ver
                                    </Link>
                                )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
