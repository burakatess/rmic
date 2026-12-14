'use client';

import { useMemo, useState } from 'react';
import { KpiCard, KpiGrid } from '@/components/ui';
import { usePlanning } from '@/components/controls/planning/PlanningContext';
import { Card, PlanningGate, PlanningHeader, SimpleTable } from '@/components/controls/planning/PlanningChrome';
import { AnnualOrganizationManagement } from '@/components/controls/planning/AnnualOrganizationManagement';
import { OrganizationManagement } from '@/components/controls/planning/OrganizationManagement';
import type { AnnualOrganization } from '@/lib/planning-api';
import { n0, n1, pct } from '@/components/controls/planning/planning-format';

function displayUnits(units: AnnualOrganization['orgUnits']) {
    const byParent = new Map<string | null, AnnualOrganization['orgUnits']>();
    const ids = new Set(units.map(unit => unit.id));
    for (const unit of units) {
        const parent = unit.parentUnitId && ids.has(unit.parentUnitId) ? unit.parentUnitId : null;
        const group = byParent.get(parent) ?? [];
        group.push(unit);
        byParent.set(parent, group);
    }
    const render = (parent: string | null, depth: number): { unit: AnnualOrganization['orgUnits'][number]; depth: number }[] =>
        (byParent.get(parent) ?? []).flatMap(unit => [{ unit, depth }, ...render(unit.id, depth + 1)]);
    return render(null, 0);
}

/**
 * Organizasyonel Kapsam — mevcut GMY › Direktörlük › Birim hiyerarşisi. Uygulanmış yıllarda kontrolün o yılki
 * organizasyon değeri (kapsam snapshot'ı) kullanılır; sonradan yapılan organizasyon değişiklikleri geçmişi bozmaz.
 */
export default function OrganizationPage() {
    const { data, year, years, names, reload } = usePlanning();
    const [open, setOpen] = useState<string | null>(null);

    const tree = useMemo(() => {
        if (!data) return null;
        const inScope = data.rows.filter((r) => r.inScope);
        const T = data.totals;
        const dirStats = (dirId: string) => {
            const rs = inScope.filter((r) => r.directorateId === dirId);
            const owners = new Set(rs.flatMap((r) => [r.assigneeId, r.secondControllerId]).filter(Boolean) as string[]);
            return { count: rs.length, exec: rs.reduce((a, r) => a + r.annual, 0), wl: rs.reduce((a, r) => a + r.workload, 0), owners: [...owners], rows: rs,
                inventory: data.rows.filter((r) => r.directorateId === dirId).length };
        };
        const gmys = data.lookups.gmys.map((g) => {
            const dirs = data.lookups.directorates.filter((d) => d.gmyId === g.id).map((d) => ({ d, s: dirStats(d.id), units: data.lookups.orgUnits.filter((u) => u.directorateId === d.id) }));
            return { g, dirs, count: dirs.reduce((a, x) => a + x.s.count, 0), wl: dirs.reduce((a, x) => a + x.s.wl, 0), exec: dirs.reduce((a, x) => a + x.s.exec, 0) };
        });
        const orphan = data.lookups.directorates.filter((d) => !d.gmyId).map((d) => ({ d, s: dirStats(d.id), units: data.lookups.orgUnits.filter((u) => u.directorateId === d.id) }));
        const noDir = inScope.filter((r) => !r.directorateId);
        const uncovered = data.lookups.directorates.filter((d) => d.isActive && !inScope.some((r) => r.directorateId === d.id));
        const uncoveredUnits = data.lookups.orgUnits.filter((u) => u.isActive && !inScope.some((r) => r.orgUnitId === u.id));
        return { gmys, orphan, noDir, uncovered, uncoveredUnits, T };
    }, [data]);

    return (
        <>
            <PlanningHeader title="Organizasyonel Kapsam" description="GMY, direktörlük ve birim bazında kontrol sayısı, tekrar, iş yükü ve kontrol sahipleri" />
            {data && <AnnualOrganizationManagement key={year} year={year} data={data.lookups}
                locked={years.find(item => item.year === year)?.locked ?? false} onSaved={reload} />}
            <details className="mb-4 rounded-xl border border-slate-200 bg-white p-3">
                <summary className="cursor-pointer text-sm font-semibold">Kurum organizasyon kataloğu</summary>
                <OrganizationManagement onSaved={reload} />
            </details>
            <PlanningGate>
                {data && tree && (
                    <div className="space-y-5">
                        <KpiGrid columns={4}>
                            <KpiCard title="Kapsamdaki GMY" value={n0(data.totals.gmys)} />
                            <KpiCard title="Kapsamdaki direktörlük" value={n0(data.totals.dirs)} subtitle={`${tree.uncovered.length} aktif direktörlük kapsam dışında`} />
                            <KpiCard title="Kapsamdaki birim" value={n0(data.totals.orgUnits)} subtitle={`${tree.uncoveredUnits.length} birim kapsam dışında`} />
                            <KpiCard title="Direktörlüğü olmayan kontrol" value={n0(tree.noDir.length)} variant={tree.noDir.length ? 'warning' : 'success'} />
                        </KpiGrid>
                        <Card title={`${year} organizasyonel kapsam`}>
                            <SimpleTable head={['Birim', 'Envanterdeki kontrol', 'Plandaki kontrol', 'Yıllık tekrar', 'İş yükü (s)', 'İş yükü payı', 'Kontrol sahipleri']}
                                rows={[...tree.gmys.flatMap((g) => [
                                    [<b key="g">{g.g.name}</b>, '', <b key="c">{n0(g.count)}</b>, <b key="e">{n0(g.exec)}</b>, <b key="w">{n0(g.wl)}</b>, pct(tree.T.workload ? g.wl / tree.T.workload : 0), ''],
                                    ...g.dirs.flatMap(({ d, s, units }) => [
                                        [<button key="d" type="button" onClick={() => setOpen(open === d.id ? null : d.id)} className="pl-4 text-left text-blue-700 hover:underline">{open === d.id ? '▾' : '▸'} {d.name}{!d.isActive && ' (pasif)'}</button>,
                                            n0(s.inventory), n0(s.count), n0(s.exec), n1(s.wl), pct(tree.T.workload ? s.wl / tree.T.workload : 0),
                                            <span key="o" className="text-xs">{s.owners.map((o) => names.staffName(o)).join(', ') || '—'}</span>],
                                        ...displayUnits(units).map(({ unit: u, depth }) => {
                                            const ur = s.rows.filter((r) => r.orgUnitId === u.id);
                                            return [<span key="u" className="text-slate-600" style={{ paddingLeft: `${2.5 + depth}rem` }}>↳ {u.name}{u.unitKind === 'SERVICE' ? ' (Servis)' : u.unitKind === 'TEAM' ? ' (Ekip)' : ''}</span>, '', n0(ur.length), n0(ur.reduce((a, r) => a + r.annual, 0)), n1(ur.reduce((a, r) => a + r.workload, 0)), '', ''];
                                        }),
                                        ...(open === d.id ? s.rows.map((r) => [<span key={r.controlId} className="pl-10 text-xs text-slate-600">{r.code} — {r.name.slice(0, 80)}</span>, '', '', n0(r.annual), n1(r.workload), '', <span key="a" className="text-xs">{names.staffName(r.assigneeId)}</span>]) : []),
                                    ]),
                                ]), ...tree.orphan.map(({ d, s }) => [<span key={d.id} className="text-slate-600">{d.name} (GMY tanımsız)</span>, n0(s.inventory), n0(s.count), n0(s.exec), n1(s.wl), pct(tree.T.workload ? s.wl / tree.T.workload : 0), ''])]}
                                footer={['Toplam', n0(data.rows.length), n0(data.totals.active), n0(data.totals.exec), n1(data.totals.workload), '%100', '']} />
                        </Card>
                        <Card title="Kontrol kapsamı dışında kalan birimler">
                            {tree.uncovered.length + tree.uncoveredUnits.length === 0 ? <p className="text-sm text-emerald-700">Tüm aktif direktörlük ve birimlerde en az bir planlı kontrol var.</p> : (
                                <ul className="space-y-1 text-sm">
                                    {tree.uncovered.map((d) => <li key={d.id}>Direktörlük: <b>{d.name}</b></li>)}
                                    {tree.uncoveredUnits.map((u) => <li key={u.id}>Birim: <b>{u.name}</b> <span className="text-slate-500">({names.dir(u.directorateId)})</span></li>)}
                                </ul>
                            )}
                        </Card>
                    </div>
                )}
            </PlanningGate>
        </>
    );
}
