import type { Prisma } from '@prisma/client';

export interface OrganizationEntry {
    id: string;
    name: string;
    code: string | null;
    isActive: boolean;
}
export interface PlanningOrganization {
    gmys: OrganizationEntry[];
    directorates: (OrganizationEntry & { gmyId: string | null })[];
    orgUnits: (OrganizationEntry & { directorateId: string; unitKind?: 'UNIT' | 'SERVICE' | 'TEAM'; parentUnitId?: string | null })[];
}

export async function loadOrganization(db: Prisma.TransactionClient, year?: number): Promise<PlanningOrganization> {
    if (year !== undefined) {
        const stored = await db.planningOrganizationYear?.findUnique({ where: { year } });
        if (stored) return stored.definition as unknown as PlanningOrganization;
    }
    const [gmys, directorates, orgUnits] = await Promise.all([
        db.gmy.findMany({ select: { id: true, name: true, code: true, isActive: true }, orderBy: { name: 'asc' } }),
        db.directorate.findMany({ select: { id: true, name: true, code: true, gmyId: true, isActive: true }, orderBy: { name: 'asc' } }),
        db.orgUnit.findMany({ select: { id: true, name: true, code: true, directorateId: true, isActive: true }, orderBy: { name: 'asc' } }),
    ]);
    return { gmys, directorates, orgUnits };
}
