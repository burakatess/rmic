/**
 * Kontrolün planlama snapshot'ı — Dönem Kontrolü (ControlYearScope) uygulanırken attributesSnapshot'a yazılır;
 * o yılın analizleri envanterdeki sonraki değişikliklerden etkilenmez. Yeni sürüm açıkça uygulanırsa yenilenir.
 */
export const isoDay = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export const SNAPSHOT_CONTROL_INCLUDE = {
    directorateRel: { select: { id: true, name: true, gmyId: true } },
    risks: { select: { riskId: true, mappingType: true } },
    regulations: { select: { articleId: true } },
} as const;

export function controlSnapshot(c: any): Record<string, unknown> {
    return {
        name: c.name, gmyId: c.directorateRel?.gmyId ?? null, directorateId: c.directorateId ?? null, orgUnitId: c.orgUnitId ?? null,
        areaCode: c.areaCode ?? null, subAreaCode: c.subAreaCode ?? null, kindCode: c.kindCode ?? null, nature: c.nature ?? null, methodCode: c.methodCode ?? null,
        priorityCode: c.priorityCode ?? null, technicalDepth: c.technicalDepth ?? null, prepHours: c.prepHours ?? null, execHours: c.execHours ?? null,
        evalHours: c.evalHours ?? null, secondReviewHours: c.secondReviewHours ?? null, secondReviewRequired: c.secondReviewRequired ?? null,
        automation: c.automation ?? null, automationPotential: c.automationPotential ?? null, automationType: c.automationType ?? null,
        automationDetail: c.automationDetail ?? null, optimizationGroupId: c.optimizationGroupId ?? null,
        riskMappings: (c.risks ?? []).map((r: any) => ({ riskId: r.riskId, mappingType: r.mappingType ?? 'PRIMARY' })), riskIds: (c.risks || []).map((r: any) => r.riskId), regulationArticleIds: (c.regulations || []).map((r: any) => r.articleId), hasMehaz: !!String(c.mehaz || '').trim(),
        version: c.version ?? null,
    };
}

/** Kontrolün sürüm snapshot'ı (ControlVersion.snapshot) — tanım + sınıflandırma + planlama varsayılanları. */
export const VERSIONED_CONTROL_FIELDS = [
    'name', 'description', 'testSteps', 'mehaz', 'type', 'nature', 'automation', 'frequency', 'selectedMonths', 'directorateId', 'gmy', 'orgUnitId',
    'areaCode', 'subAreaCode', 'kindCode', 'methodCode', 'priorityCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours',
    'secondReviewHours', 'secondReviewRequired', 'automationPotential', 'automationType', 'automationDetail', 'optimizationGroupId',
    'planningNote', 'status',
] as const;

export function versionSnapshot(c: any): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of VERSIONED_CONTROL_FIELDS) {
        const v = c[f];
        out[f] = v instanceof Date ? v.toISOString() : v ?? null;
    }
    return out;
}

export function inventoryDefinition(control: Record<string, any>) {
    return {
        ...controlSnapshot(control),
        ...versionSnapshot(control),
        directorate: control.directorate ?? null,
        notes: control.notes ?? null,
        contactPersonId: control.contactPersonId ?? null,
        controlPeriod: control.controlPeriod ?? null,
        controlDate: control.controlDate ? new Date(control.controlDate).toISOString() : null,
    };
}

/** Eşleştirmeler ilişki bazlı erişim kurallarıyla ayrı okunur. */
export function inventoryFields(definition: unknown) {
    const { riskIds: _riskIds, riskMappings: _riskMappings, regulationArticleIds: _articles, ...fields } =
        definition as Record<string, unknown>;
    return fields;
}

export interface AnnualRiskMapping {
    riskId: string;
    mappingType: string;
}

export function annualMappings(definition: unknown) {
    const value = definition as { riskIds?: string[]; riskMappings?: AnnualRiskMapping[]; regulationArticleIds?: string[] };
    const mapping = new Map(value.riskMappings?.map(row => [row.riskId, row]));
    return {
        risks: (value.riskIds ?? []).map(riskId => mapping.get(riskId) ?? { riskId, mappingType: 'PRIMARY' }),
        articles: value.regulationArticleIds ?? [],
    };
}
