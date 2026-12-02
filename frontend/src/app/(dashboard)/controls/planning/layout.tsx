'use client';

import { Suspense } from 'react';
import { PermissionGate } from '@/components/auth';
import { PageShell, LoadingState, EmptyState } from '@/components/ui';
import { PlanningProvider } from '@/components/controls/planning/PlanningContext';

/**
 * Kontrol Yönetimi › Planlama ekranları. Erişim Yıllık Plan ile aynıdır (control:*): kapasite ve kişi bazlı
 * iş yükü içerdiği için genel okuma açılmadı. Backend uçları aynı kuralı ayrıca uygular (frontend tek katman değildir).
 */
export default function PlanningLayout({ children }: { children: React.ReactNode }) {
    return (
        <PermissionGate permission="control:*" fallback={
            <PageShell><EmptyState title="Bu ekran için yetkiniz yok" description="Yıllık planlama, kapasite ve analiz ekranları Kontrol Yönetimi yöneticileri (control:*) içindir. Kullanım Rehberi ve Veri Sözlüğü'ne Kontrol Yönetimi menüsünden ulaşabilirsiniz." /></PageShell>
        }>
            <Suspense fallback={<LoadingState message="Planlama ekranı yükleniyor…" />}>
                <PlanningProvider>
                    <PageShell>{children}</PageShell>
                </PlanningProvider>
            </Suspense>
        </PermissionGate>
    );
}
