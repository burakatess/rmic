/** BTİK yıllık planlama — backend `controls/planning` yanıt tipleri (PlanningService.serialize). */

export interface PlanningParam { id?: string; year?: number; group: string; code: string; name: string; description?: string | null; parentCode?: string | null; value?: any; isActive?: boolean; isSystem?: boolean; sortOrder?: number }

export interface ParamGroupMeta { code: string; name: string; category: string; valueType: 'none' | 'freq' | 'depth' | 'rate' | 'difficulty' | 'number' | 'sys'; parent?: string; system?: boolean; description: string }

export interface AutomationCalc { rate: number; open: number; after: number; saving: number; gross: number; dev: number; maint: number; net1: number; next: number; scores: Record<string, number>; score: number; priority: string; quadrant: string; gainBand: string; inC: boolean; scenarioSaving: number }

export interface MonthAssignment {
    month: number;
    assigneeId: string;
    secondControllerId: string;
}

export interface PlanRow {
    controlId: string; code: string; name: string; controlCode: string; description?: string; status: 'ACTIVE' | 'PASSIVE'; eligible: boolean;
    inScope: boolean; active: boolean; hasScope: boolean; scopeId: string | null; scopeCode: string | null; removedScope: boolean; inDraft: boolean;
    occurrences?: { id: string; slot: number; periodKey: string; plannedDate: string }[];
    retrospectiveReason?: string | null;
    pendingAction: 'ADD' | 'REMOVE' | 'MODIFY' | 'NONE'; versionBehind: boolean; version: number; referenceMonth: number | null;
    frequency: string; freqName: string; months: number[]; counts: number[]; annual: number;
    testMonths?: number[];
    unit: { hz: number; uyg: number; deg: number; ik: number }; src: { hz: string; uyg: string; deg: string; ik: string };
    secondRequired: boolean; firstUnit: number; unitTotal: number; workload: number; firstWL: number; secondWL: number;
    monthlyWL: number[]; monthlyFirst: number[]; monthlySecond: number[]; missing: string[]; auto: AutomationCalc | null;
    gmyId: string | null; directorateId: string | null; orgUnitId: string | null; areaCode: string | null; subAreaCode: string | null; kindCode: string | null;
    nature: string | null; methodCode: string | null; priorityCode: string | null; technicalDepth: number | null; automation: string | null;
    automationPotential: string | null; automationType: string | null; optimizationGroupId: string | null;
    assigneeId: string | null; secondControllerId: string | null; validFrom: string | null; validTo: string | null; riskIds: string[]; regulationArticleIds: string[]; hasMehaz: boolean;
    monthAssignments?: MonthAssignment[];
    plannedStartDate: string | null; plannedEndDate: string | null; planningNote: string | null; yearOverrides: Record<string, unknown>;
    /** Taslak kalemi uygulanmış (onaylanıp testleri üretilmiş) mı. */
    draftApplied?: boolean;
    /** Yılın operasyonel testleri (iptal/kapsam dışı hariç); byMonth: planlanan aya göre test kodu ve durumu. */
    tests?: { generated: number; started: number; completed: number; byMonth: Record<number, { testNo: string; status: string }> };
}

export interface MonthlyRow { no: number; name: string; exec: number; wl: number; first: number; second: number; cap: number; util: number; distinct: number }
export interface StaffRow {
    userId: string; name: string; isActive: boolean; teamMember: boolean; areaCodes: string[];
    cap: { saat: number; izin: number; egitim: number; rates: Record<string, number>; grossHours: number; holidayHours: number; leaveHours: number; trainingHours: number; netDays: number; netHours: number; ded: Record<string, number>; share: number; capacity: number; monthlyCap: number[] };
    firstWL: number; secondWL: number; total: number; remaining: number; util: number; monthly: number[]; monthlyFirst: number[]; monthlySecond: number[]; monthlyUtil: number[]; count1: number; count2: number;
}
export interface Agg { key: string; name: string; count: number; exec: number; wl: number; first: number; second: number; monthly: number[]; monthlyExec: number[]; controlIds: string[] }
export interface PlanWarning { level: 'Kritik' | 'Uyarı' | 'Bilgi'; code: string; msg: string }

export interface YearComparePair {
    fromYear: number; toYear: number; added: string[]; removed: string[]; freqChanged: { controlId: string; from: string; to: string; execFrom: number; execTo: number }[];
    monthsChanged: { controlId: string; from: number[]; to: number[] }[]; durationChanged: { controlId: string; from: number; to: number }[];
    assigneeChanged: { controlId: string }[]; orgChanged: { controlId: string; from: string | null; to: string | null }[]; revisedCount: number;
    delta: { active: number; exec: number; workload: number; capacity: number };
}

export interface PlanningAnalysis {
    year: number; mode: 'plan' | 'actual' | 'approved';
    meta: { source: string; paramSourceYear: number | null; inheritedParams: boolean; draftStatus: string | null; draftRevision: number; revisionNo?: number };
    yearInfo: { exists: boolean; yearStatus: string | null; planStatus: string | null; locked: boolean; planStatusLabel: string };
    cal: { months: { no: number; name: string; cal: number; weekdays: number; work: number; half: number; capDays: number; daily: number; weekly: number }[]; weekdays: number; work: number; capDays: number; holidayLoss: number; holidaysDefined: boolean };
    sys: Record<string, any>;
    totals: Record<string, number>;
    monthly: MonthlyRow[]; peak: MonthlyRow; low: MonthlyRow;
    staff: StaffRow[]; unassigned: { controlId: string; role: string; wl: number }[];
    by: Record<string, Record<string, Agg>>;
    warnings: PlanWarning[];
    coverage: {
        regulationLinks: number; byRegulation: { regulationId: string; name: string; group: string; count: number; refs: number; articleCount: number; exec: number; wl: number; controlIds: string[] }[];
        byGroup: { group: string; count: number; refs: number; wl: number; controlIds: string[] }[];
        byArticle: { articleId: string; regulationName: string; articleCode: string; count: number; wl: number; controlIds: string[] }[];
        noRegulation: string[]; noMehaz: string[]; multiRegulation: string[]; riskLinks: number; byRisk: Record<string, string[]>; noRisk: string[];
    };
    autoSum: { byPotential: Record<string, any>; byPriority: Record<string, any>; matrix: Record<string, string[]>; gross: number; net1: number; next: number; dev: number; maint: number; inC: number; inCGross: number; inCNet1: number; scenarioSaving: number; ranked: string[] };
    opt: { id: string; code: string; name: string; synergyRate: number; count: number; dirs: number; wl: number; open: number; openNet: number; saving: number; savingNet: number; perItem: { controlId: string; saving: number; savingNet: number }[] }[];
    donemSonu: { wl: number; first: number; second: number; exec: number; auto: number }[];
    rows: PlanRow[];
    previous: YearComparePair | null;
    lookups: {
        directorates: { id: string; name: string; code: string | null; gmyId: string | null; isActive: boolean }[];
        gmys: { id: string; name: string; code: string | null; isActive: boolean }[];
        orgUnits: { id: string; name: string; code: string | null; directorateId: string; isActive: boolean; unitKind?: 'UNIT' | 'SERVICE' | 'TEAM'; parentUnitId?: string | null }[];
        risks: { id: string; riskId: string; name: string; status: string; directorateId: string | null; dogalRiskSeviyesi: string | null }[];
        users: Record<string, { name: string; isActive: boolean; email?: string }>;
        params: Record<string, { code: string; name: string; parentCode?: string | null; isActive?: boolean; value?: any }[]>;
        paramGroups: ParamGroupMeta[]; frequencyLabels: Record<string, string>; natureLabels: Record<string, string>; automationLabels: Record<string, string>;
    };
}

export interface PlanningYearRow { year: number; status: string; defined: boolean; copiedFromYear?: number | null; note?: string | null; planStatus: string | null; planStatusLabel: string; locked: boolean }

export interface TeamMember {
    id: string; year: number; userId: string; isActive: boolean; roleTitle: string | null; dailyHours: number | null; leaveDays: number | null; trainingDays: number | null;
    meetingRate: number | null; adminRate: number | null; otherRate: number | null; reserveRate: number | null; expertiseCodes: string[]; areaCodes: string[]; note: string | null;
    user: { id: string; firstName: string; lastName: string; email: string; isActive: boolean; deletedAt: string | null; department: string | null; role: { name: string } };
}

export interface Holiday { id: string; date: string; description: string; halfDay: boolean }

export interface FieldMeta { key: string; template: string; label: string; section: string; required: string; type: string; values: string; max?: number; example: string; whenEmpty: string; updatable: string; screens: string; description: string }
