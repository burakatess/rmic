'use client';

import { Suspense } from 'react';
import { redirect, useSearchParams } from 'next/navigation';
import { PermissionGate, useAuth } from '@/components/auth/AuthProvider';
import OperationalControlPeriods from '@/components/controls/OperationalControlPeriods';
import OperationalControlTests from '@/components/controls/OperationalControlTests';
import { readPlanningYear } from '@/components/controls/planning/PlanningContext';
import { EmptyState, LoadingState, PageShell } from '@/components/ui';

function AnnualPlanContent() {
    const search = useSearchParams();
    const year = readPlanningYear(search);
    const view = search.get('view');
    const { hasPermission } = useAuth();

    if (view === 'planning') redirect(`/controls/planning/calendar?year=${year}`);
    // Eski dönem listesi bağlantıları ve yalnız görüntüleme yetkisi olan kullanıcılar.
    if (view === 'periods' || (!view && !hasPermission('control:test') && hasPermission('control:view'))) {
        return (
            <PermissionGate permission="control:view" fallback={<EmptyState title="Dönem kontrollerine erişim yetkiniz yok" />}>
                <OperationalControlPeriods key={year} />
            </PermissionGate>
        );
    }
    return (
        <PermissionGate permission="control:test" fallback={<EmptyState title="Kontrol testlerine erişim yetkiniz yok" />}>
            <OperationalControlTests key={year} year={year} />
        </PermissionGate>
    );
}

export default function AnnualPlanPage() {
    return (
        <Suspense fallback={<PageShell><LoadingState message="Yıllık Plan yükleniyor..." /></PageShell>}>
            <AnnualPlanContent />
        </Suspense>
    );
}
