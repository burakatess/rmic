/** BTİK yıllık planlama API'si — tüm planlama ekranları hesapları backend'den (tek kaynak) alır. */
import api from './api';
import type { PlanningTemplateReference } from './planning-excel';
import type { FieldMeta, Holiday, PlanningAnalysis, PlanningParam, PlanningYearRow, TeamMember } from '@/types/planning';
import type { CalendarPreview, CalendarSettings } from '@/components/controls/calendar/calendar-model';

export type YearTransferGroup = 'INVENTORY' | 'PARAMETERS' | 'TEAM' | 'RISKS' | 'REGULATIONS' | 'ORGANIZATION' | 'CALENDAR' | 'ASSIGNMENTS';
export interface YearTransfer {
    sourceYear: number;
    targetYear: number;
    groups: YearTransferGroup[];
    preview: boolean;
}
export interface YearTransferResult {
    inventory: number;
    existingInventory: number;
    parameters: number;
    team: number;
    draftRows: number;
    organization: number;
    mappings: number;
    preview: boolean;
}

const P = '/controls/planning';
type Body = Record<string, unknown>;

export interface AnnualOrganizationEntry { id: string; name: string; code: string | null; isActive: boolean }
export interface AnnualOrganization {
    gmys: AnnualOrganizationEntry[];
    directorates: (AnnualOrganizationEntry & { gmyId: string | null })[];
    orgUnits: (AnnualOrganizationEntry & { directorateId: string; unitKind?: 'UNIT' | 'SERVICE' | 'TEAM'; parentUnitId?: string | null })[];
}
export interface AnnualOrganizationEdit {
    kind: 'GMY' | 'DIRECTORATE' | 'UNIT';
    id: string;
    name: string;
    parentId?: string | null;
    unitKind?: 'UNIT' | 'SERVICE' | 'TEAM';
    parentUnitId?: string | null;
    isActive: boolean;
}

export const planningApi = {
    yearOrganization: (year: number, includeCatalog = false) => api.request<AnnualOrganization>(`${P}/years/${year}/organization${includeCatalog ? "?catalog=true" : ""}`),
    updateYearOrganization: (year: number, body: AnnualOrganizationEdit) =>
        api.request<AnnualOrganization>(`${P}/years/${year}/organization`, { method: 'PUT', body }),
    analysis: (year: number, mode: 'plan' | 'actual' | 'approved' = 'plan') => api.request<PlanningAnalysis>(`${P}/${year}/analysis?mode=${mode}`),
    compare: (years: number[]) => api.request<any>(`${P}/compare?years=${years.join(',')}`),
    years: () => api.request<PlanningYearRow[]>(`${P}/years`),
    transferYear: (body: YearTransfer) => api.request<YearTransferResult>(`${P}/years/transfer`, { method: 'POST', body }),
    transferHistory: (year: number) => api.request<{ id: string; createdAt: string; newValue: YearTransferResult & { sourceYear: number } }[]>(`${P}/years/${year}/transfers`),
    createYear: (body: { year: number; copyFromYear?: number; copyTeam?: boolean; note?: string }) => api.request<any>(`${P}/years`, { method: 'POST', body }),
    setYearStatus: (year: number, status: 'ACTIVE' | 'ARCHIVED', note?: string) => api.request<any>(`${P}/years/${year}`, { method: 'PATCH', body: { status, note } }),
    params: (year: number) => api.request<{ sourceYear: number | null; inherited: boolean; params: PlanningParam[]; lock: { locked: boolean; planStatus: string | null; yearStatus: string | null } }>(`${P}/years/${year}/params`),
    paramUsage: (year: number, group: string, code: string) => api.request<{ controls: number; children: number; team: number; total: number }>(`${P}/years/${year}/params/usage?group=${encodeURIComponent(group)}&code=${encodeURIComponent(code)}`),
    createParam: (year: number, body: Body) => api.request<PlanningParam>(`${P}/years/${year}/params`, { method: 'POST', body }),
    updateParam: (id: string, body: Body) => api.request<PlanningParam>(`${P}/params/${id}`, { method: 'PATCH', body }),
    deleteParam: (id: string) => api.request<any>(`${P}/params/${id}`, { method: 'DELETE' }),
    holidays: (year: number) => api.request<Holiday[]>(`${P}/years/${year}/holidays`),
    createHoliday: (body: { date: string; description: string; halfDay?: boolean }) => api.request<Holiday>(`${P}/holidays`, { method: 'POST', body }),
    updateHoliday: (id: string, body: Body) => api.request<Holiday>(`${P}/holidays/${id}`, { method: 'PATCH', body }),
    deleteHoliday: (id: string) => api.request<any>(`${P}/holidays/${id}`, { method: 'DELETE' }),
    team: (year: number) => api.request<TeamMember[]>(`${P}/years/${year}/team`),
    saveTeamMember: (year: number, body: Body) => api.request<TeamMember>(`${P}/years/${year}/team`, { method: 'PUT', body }),
    removeTeamMember: (id: string) => api.request<any>(`${P}/team/${id}`, { method: 'DELETE' }),
    orgUnits: () => api.request<any[]>(`${P}/org-units`),
    createOrgUnit: (body: Body) => api.request<any>(`${P}/org-units`, { method: 'POST', body }),
    updateOrgUnit: (id: string, body: Body) => api.request<any>(`${P}/org-units/${id}`, { method: 'PATCH', body }),
    optGroups: () => api.request<any[]>(`${P}/opt-groups`),
    saveOptGroup: (id: string | null, body: Body) => api.request<any>(id ? `${P}/opt-groups/${id}` : `${P}/opt-groups`, { method: id ? 'PATCH' : 'POST', body }),
    scenario: (year: number, body: Body) => api.request<any>(`${P}/${year}/scenario`, { method: 'POST', body }),
    calendarPreview: (year: number, body: CalendarSettings & { controlId: string; inScope: boolean }) =>
        api.request<CalendarPreview>(`${P}/${year}/calendar-preview`, { method: 'POST', body }),
    scenarios: (year: number) => api.request<any[]>(`${P}/${year}/scenarios`),
    saveScenario: (year: number, name: string, params: Body) => api.request<any>(`${P}/${year}/scenarios`, { method: 'POST', body: { name, params } }),
    deleteScenario: (id: string) => api.request<any>(`${P}/scenarios/${id}`, { method: 'DELETE' }),
    suggestMonths: (year: number, controlIds: string[]) => api.request<{ controlId: string; months: number[]; referenceMonth: number | null }[]>(`${P}/${year}/suggest-months`, { method: 'POST', body: { controlIds } }),
    suggestAssignments: (year: number, mode: 'missing' | 'all') => api.request<{ controlId: string; assigneeId: string | null; secondControllerId: string | null }[]>(`${P}/${year}/suggest-assignments`, { method: 'POST', body: { mode } }),
    importRows: (body: Body) => api.request<any>(`${P}/import`, { method: 'POST', body }),
    importJobs: () => api.request<any[]>(`${P}/import/jobs`),
    importJob: (id: string) => api.request<any>(`${P}/import/jobs/${id}`),
    inventoryExport: (year?: number) => api.request<any[]>(`${P}/export/inventory${year ? `?year=${year}` : ''}`),
    templateReference: (year: number) => api.request<PlanningTemplateReference>(`${P}/${year}/template-reference`),
    dictionary: () => api.request<{ templateVersion: string; fields: FieldMeta[]; linkColumns: string[]; paramGroups: any[]; planStatuses: Record<string, string>; frequencies: Record<string, string> }>(`/controls/planning-guide/dictionary`),
    // Yıllık Plan (mevcut taslak motoru) — planlama ekranlarından yazma
    // Kapsam belirtilmezse backend "İşlerim" kapsamına düşer ve yönetici kendi sahibi olmadığı kontrolleri
    // planlayamaz (403). Planlama ekranları kurum kapsamıyla çalışır; yetki yoksa backend güvenle daraltır.
    planDraftItems: (year: number, expectedRevision: number, items: Body[]) => api.request<any>(`/controls/annual-plan/${year}/draft/items?scope=ORG`, { method: 'POST', body: { expectedRevision, items } }),
    planReview: (year: number, expectedRevision: number, note?: string) => api.request<any>(`/controls/annual-plan/${year}/review`, { method: 'POST', body: { expectedRevision, note } }),
    planRevisions: (year: number) => api.request<any[]>(`/controls/annual-plan/${year}/revisions`),
    controlVersions: (id: string) => api.request<{ versions: any[]; scopes: { year: number; controlVersion: number | null; status: string }[] }>(`/controls/${id}/versions`),
    copyControl: (id: string, name?: string) => api.request<any>(`/controls/${id}/copy`, { method: 'POST', body: { name } }),
};

export default planningApi;
