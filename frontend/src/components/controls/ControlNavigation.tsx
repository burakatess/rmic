'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/auth';

const SECTIONS: { group: string; items: { href: string; label: string; permission?: string }[] }[] = [
    { group: 'Planlama', items: [
        { href: '/controls/planning', label: 'Ana Sayfa' },
        { href: '/controls', label: 'Kontrol Envanteri', permission: 'control:view' },
        { href: '/controls/annual-plan', label: 'Yıllık Plan' },
        { href: '/controls/planning/calendar', label: 'Takvim' },
    ] },
    { group: 'Kapasite ve Analiz', items: [
        { href: '/controls/planning/distribution', label: 'Periyodik Dağılım' },
        { href: '/controls/planning/team', label: 'Ekip ve Kapasite' },
        { href: '/controls/planning/workload', label: 'İş Yükü' },
        { href: '/controls/planning/organization', label: 'Organizasyon' },
        { href: '/controls/planning/portfolio', label: 'Portföy' },
        { href: '/controls/planning/matrix', label: 'Risk ve Mevzuat' },
        { href: '/controls/planning/compare', label: 'Yıllar Arası' },
    ] },
    { group: 'Operasyon', items: [
        { href: '/controls/agenda', label: 'Dönem Kontrolleri', permission: 'control:view' },
        { href: '/controls/testing', label: 'Kontrol Testleri', permission: 'control:test' },
        { href: '/controls/mapping', label: 'Eşleştirme', permission: 'control:view' },
    ] },
    { group: 'Veri Yönetimi', items: [
        { href: '/controls/planning/import-export', label: 'Import / Export' },
        { href: '/controls/planning/parameters', label: 'Parametreler' },
        { href: '/controls/planning-guide', label: 'Rehber', permission: 'control:view' },
    ] },
];

export function ControlNavigation() {
    const pathname = usePathname();
    const year = useSearchParams().get('year');
    const { hasPermission } = useAuth();
    const items = SECTIONS.flatMap(group => group.items);
    const activeHref = items.filter(({ href }) => pathname === href || pathname.startsWith(href + '/'))
        .sort((a, b) => b.href.length - a.href.length)[0]?.href;

    return (
        <nav aria-label="Kontrol Yönetimi" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
            {SECTIONS.map(({ group, items }) => {
                const visible = items.filter(item => hasPermission(item.permission ?? 'control:*'));
                return visible.length > 0 && (
                    <div key={group} className="flex flex-wrap items-center gap-1">
                        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{group}</span>
                        {visible.map(item => {
                            const active = activeHref === item.href;
                            const carriesYear = item.href.startsWith('/controls/planning') && item.href !== '/controls/planning-guide'
                                || ['/controls/annual-plan', '/controls/agenda', '/controls/testing'].includes(item.href);
                            const href = year && carriesYear ? item.href + '?' + new URLSearchParams({ year }) : item.href;
                            return (
                                <Link key={item.href} href={href} aria-current={active ? 'page' : undefined}
                                    className={`rounded-md px-2.5 py-1.5 text-[13px] ${active ? 'bg-blue-600 font-semibold text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
                                    {item.label}
                                </Link>
                            );
                        })}
                    </div>
                );
            })}
        </nav>
    );
}
