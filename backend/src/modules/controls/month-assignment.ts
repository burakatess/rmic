export interface MonthAssignment {
    month: number;
    assigneeId: string;
    secondControllerId: string;
}

export function monthAssignment(
    parameters: { assigneeId?: string | null; secondControllerId?: string | null; monthAssignments?: unknown },
    month: number,
) {
    const rows = Array.isArray(parameters.monthAssignments) ? parameters.monthAssignments as MonthAssignment[] : [];
    const override = rows.find(row => row.month === month);
    return {
        assigneeId: override?.assigneeId ?? parameters.assigneeId ?? null,
        secondControllerId: override?.secondControllerId ?? parameters.secondControllerId ?? null,
    };
}
