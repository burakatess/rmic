BEGIN;

CREATE TABLE "ControlInventoryYear" (
    "id" TEXT NOT NULL,
    "controlId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ControlInventoryYear_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ControlInventoryYear_controlId_fkey" FOREIGN KEY ("controlId") REFERENCES "Control"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ControlInventoryYear_controlId_year_key" ON "ControlInventoryYear"("controlId", "year");
CREATE INDEX "ControlInventoryYear_year_idx" ON "ControlInventoryYear"("year");

WITH membership AS (
    SELECT id AS "controlId", extract(year FROM "createdAt")::integer AS year FROM "Control"
    UNION SELECT "controlId", year FROM "ControlYearScope"
    UNION SELECT i."controlId", d.year FROM "AnnualPlanDraftItem" i JOIN "AnnualPlanDraft" d ON d.id = i."draftId"
), fields AS (
    SELECT c.id, jsonb_object_agg(j.key, j.value) AS fields
    FROM "Control" c CROSS JOIN LATERAL jsonb_each(to_jsonb(c)) j
    WHERE j.key IN ('name', 'description', 'testSteps', 'mehaz', 'type', 'nature', 'automation', 'frequency',
        'selectedMonths', 'directorateId', 'directorate', 'gmy', 'orgUnitId', 'areaCode', 'subAreaCode', 'kindCode',
        'methodCode', 'priorityCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours',
        'secondReviewRequired', 'automationPotential', 'automationType', 'automationDetail', 'optimizationGroupId',
        'planningNote', 'status', 'notes', 'contactPersonId', 'controlDate', 'controlPeriod', 'version')
    GROUP BY c.id
)
INSERT INTO "ControlInventoryYear" (id, "controlId", year, definition)
SELECT 'inventory:' || m."controlId" || ':' || m.year, m."controlId", m.year,
    f.fields
    || jsonb_build_object(
        'gmyId', d."gmyId",
         'riskMappings', coalesce((SELECT jsonb_agg(jsonb_build_object('riskId', r."riskId", 'mappingType', r."mappingType")) FROM "ControlRiskMapping" r WHERE r."controlId" = c.id), '[]'::jsonb),
        'riskIds', coalesce((SELECT jsonb_agg(r."riskId") FROM "ControlRiskMapping" r WHERE r."controlId" = c.id), '[]'::jsonb),
        'regulationArticleIds', coalesce((SELECT jsonb_agg(r."articleId") FROM "ControlRegulation" r WHERE r."controlId" = c.id), '[]'::jsonb)
    )
    || coalesce(s."attributesSnapshot", '{}'::jsonb)
    || jsonb_strip_nulls(jsonb_build_object(
        'name', s."snapshotName", 'description', s."snapshotDescription", 'testSteps', s."snapshotTestSteps",
        'mehaz', s."snapshotMehaz", 'frequency', s.frequency,
        'selectedMonths', s."selectedMonths", 'controlDate', s."controlDate", 'version', s."controlVersion"
    ))
FROM membership m JOIN "Control" c ON c.id = m."controlId"
JOIN fields f ON f.id = c.id
LEFT JOIN "Directorate" d ON d.id = c."directorateId"
LEFT JOIN "ControlYearScope" s ON s."controlId" = m."controlId" AND s.year = m.year;

COMMIT;
