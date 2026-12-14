import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { computeScopePeriods, filterPeriodsByValidity } from '../control-period.util';

export async function syncDraftOccurrences(db: Prisma.TransactionClient, draftId: string, controlIds: string[]) {
    if (!controlIds.length) return;
    const draft = await db.annualPlanDraft.findUniqueOrThrow({
        where: { id: draftId },
        select: {
            year: true,
            items: {
                where: { controlId: { in: controlIds } },
                include: { occurrences: { select: { id: true, slot: true } }, control: { select: { frequency: true, selectedMonths: true, controlDate: true } } },
            },
        },
    });
    const [scopes, inventory] = await Promise.all([
        db.controlYearScope.findMany({
            where: { year: draft.year, controlId: { in: controlIds }, status: 'ACTIVE' },
            include: { occurrences: { select: { id: true, periodKey: true } } },
        }),
        db.controlInventoryYear.findMany({
            where: { year: draft.year, controlId: { in: controlIds } },
            select: { controlId: true, definition: true },
        }),
    ]);
    const byControl = new Map(scopes.map(scope => [scope.controlId, scope]));
    const definitions = new Map(inventory.map(row => [row.controlId, row.definition as Partial<typeof draft.items[number]['control']>]));
    const values: Prisma.Sql[] = [];
    for (const item of draft.items) {
        if (!item.inScope) continue;
        const scope = byControl.get(item.controlId);
        const definition = definitions.get(item.controlId);
        const date = item.frequency ? item.controlDate : scope?.controlDate ?? definition?.controlDate ?? item.control.controlDate;
        const periods = computeScopePeriods(item.frequency ?? scope?.frequency ?? definition?.frequency ?? item.control.frequency, draft.year, {
            referenceMonth: item.frequency ? item.referenceMonth : scope?.referenceMonth,
            selectedMonths: item.frequency ? item.selectedMonths : scope?.selectedMonths ?? definition?.selectedMonths ?? item.control.selectedMonths,
            controlDate: date ? new Date(date) : null,
        });
        const activeKeys = new Set(filterPeriodsByValidity(periods, item.plannedStartDate ?? scope?.plannedStartDate, item.plannedEndDate ?? scope?.plannedEndDate)
            .map(period => period.periodKey));
        const operationalIds = new Map(scope?.occurrences.map(occurrence => [occurrence.periodKey, occurrence.id]));
        const usedIds = new Set(item.occurrences.map(occurrence => occurrence.id));
        for (const [index, period] of periods.entries()) {
            const operationalId = operationalIds.get(period.periodKey);
            const id = operationalId && !usedIds.has(operationalId) ? operationalId : randomUUID();
            values.push(Prisma.sql`(${id}, ${item.id}, ${index + 1}, ${period.periodKey}, ${period.targetDate}, ${activeKeys.has(period.periodKey)})`);
        }
    }

    await db.annualPlanDraftOccurrence.updateMany({
        where: { draftItemId: { in: draft.items.map(item => item.id) }, active: true },
        data: { active: false },
    });
    for (let start = 0; start < values.length; start += 500) {
        await db.$executeRaw(Prisma.sql`
            INSERT INTO "AnnualPlanDraftOccurrence" (id, "draftItemId", slot, "periodKey", "plannedDate", active)
            VALUES ${Prisma.join(values.slice(start, start + 500))}
            ON CONFLICT ("draftItemId", slot) DO UPDATE
            SET "periodKey" = excluded."periodKey", "plannedDate" = excluded."plannedDate", active = excluded.active
        `);
    }
}
