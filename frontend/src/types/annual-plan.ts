export type AnnualPlanScope = 'MINE' | 'UNIT' | 'ORG';

export interface AnnualPlanWorkload {
    controlCount: number;
    totalTasks: number;
    byMonth: number[];
    byFrequency: Record<string, number>;
    adHocCount: number;
    missingScheduleCount: number;
    dailyExcludedCount: number;
    peakMonths: number[];
    peakCount: number;
}

export interface AnnualPlanRow {
    controlId: string;
    controlCode: string;
    name: string;
    description: string;
    frequency: string;
    directorateId: string | null;
    directorateName: string | null;
    ownerId: string;
    inScope: boolean;
    effectiveFrequency: string;
    effectiveReferenceMonth: number | null;
    effectiveSelectedMonths: string[];
    effectiveControlDate: string | null;
    assigneeId: string | null;
    secondControllerId: string | null;
    assignmentComplete: boolean;
    plannedTestCount: number;
    isAdHoc: boolean;
    missingSchedule: boolean;
    changedInDraft: boolean;
    pendingAction: 'NONE' | 'ADD' | 'REMOVE' | 'MODIFY';
    prevYearScoped: boolean;
    nextYearScoped: boolean;
}

export interface EligibleController {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
}

export interface WorkloadByAssigneeEntry {
    userId: string; name: string; controlCount: number; taskCount: number; byMonth: number[];
}

export interface WorkloadByAssignee {
    byAssignee: WorkloadByAssigneeEntry[];
    bySecondController: { userId: string; name: string; reviewCount: number }[];
    unassignedControlCount: number;
    unassignedTaskCount: number;
}

export interface AnnualPlanWorkspace {
    year: number;
    draftId: string;
    draftRevision: number;
    draftStatus: 'OPEN' | 'IN_REVIEW' | 'PENDING_APPROVAL' | 'CHANGES_REQUESTED' | 'APPROVED' | 'APPLIED';
    /** Backend hesaplar (annual-plan.service getWorkspace): onay/değişiklik isteme yetenekleri. */
    capabilities?: { canApprove: boolean; canRequestChanges: boolean };
    draftUpdatedAt: string;
    draftLastAppliedAt: string | null;
    submittedAt?: string | null;
    submittedById?: string | null;
    approvedAt?: string | null;
    approvedById?: string | null;
    approvedRevision?: number | null;
    decisionNote?: string | null;
    /** Onay bekleyen planda: gönderen ve onaylayabilecek yöneticiler */
    pendingApproval?: { submittedAt: string | null; submittedBy: { id: string; name: string } | null; approvers: Array<{ id: string; name: string }> } | null;
    scope: {
        applied: AnnualPlanScope;
        directorateIds: string[] | null;
        options: {
            mine: { available: true };
            unit: { available: boolean; directorates: { id: string; name: string }[] };
            org: { available: boolean };
        };
    };
    workload: AnnualPlanWorkload;
    changedCount: number;
    page: number;
    pageSize: number;
    totalCount: number;
    data: AnnualPlanRow[];
}

export interface AnnualPlanDraftItem {
    id: string;
    draftId: string;
    controlId: string;
    inScope: boolean;
    frequency: string | null;
    selectedMonths: string[];
    controlDate: string | null;
    reason: string | null;
}

export interface AnnualPlanAssignmentDecision {
    controlId: string;
    taskId: string;
    action: 'KEEP' | 'REASSIGN';
}

export interface AnnualPlanConflict {
    type?: 'ASSIGNMENT' | 'SCOPE_REMOVAL';
    controlId: string; controlCode: string; name: string; reason: string;
    assigneeName?: string; secondControllerName?: string;
    ongoingTasks: {
        id: string; testNo: string; periodLabel?: string; status: string;
        assigneeName?: string; secondControllerName?: string;
    }[];
}

export interface AnnualPlanPreview {
    retrospectivePlans?: { controlId: string; code?: string; reason: string }[];
    savedAssignmentDecisions?: AnnualPlanAssignmentDecision[];
    toAdd: { controlId: string; controlCode: string; name: string; frequency: string; periodCount: number; assigneeId: string | null; secondControllerId: string | null }[];
    toRemove: { controlId: string; controlCode: string; name: string }[];
    toModify: {
        controlId: string; controlCode: string; name: string; fromFrequency: string; toFrequency: string;
        toCreate: number; toCancel: number; protectedCount: number;
        assigneeChange: { from: string | null; to: string | null } | null;
        secondControllerChange: { from: string | null; to: string | null } | null;
    }[];
    conflicts: AnnualPlanConflict[];
    missingSchedule: { controlId: string; controlCode: string; name: string }[];
    assignmentBlocked: { controlId: string; controlCode: string; name: string }[];
    /** Uyarı: kapsama alınıyor ama bu yıl kalan dönemi olmadığı için görev oluşmayacak. */
    noUpcomingTasks?: { controlId: string; controlCode: string; name: string; frequency: string }[];
    taskSummary: { toCreate: number; toCancel: number; protectedCount: number; moved?: number };
    blocked: boolean;
}

export interface AnnualPlanApplyResult {
    applied: boolean;
    requiresDecision: boolean;
    added?: number;
    removed?: number;
    modified?: number;
    tasksCreated?: number;
}

/** Kapsam tablosu yıl sütunları: kontrol × yıl etkin kapsam durumu ve her yılın taslak bilgisi. */
export interface AnnualPlanScopeMatrix {
    years: Array<{ year: number; draftRevision: number; draftStatus: AnnualPlanWorkspace['draftStatus']; editable: boolean }>;
    cells: Record<string, Record<number, { inScope: boolean; pendingAction: 'ADD' | 'REMOVE' | 'NONE' }>>;
}
