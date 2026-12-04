BEGIN;

CREATE TABLE "PlanningOrganizationYear" (
    "year" INTEGER PRIMARY KEY,
    "definition" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

WITH years AS (
    SELECT year FROM "PlanningYear" UNION SELECT year FROM "ControlYearScope"
    UNION SELECT year FROM "ControlInventoryYear" UNION SELECT year FROM "AnnualPlanDraft"
), organization AS (
    SELECT jsonb_build_object(
        'gmys', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', code, 'isActive', "isActive") ORDER BY name) FROM "Gmy"), '[]'::jsonb),
        'directorates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', code, 'gmyId', "gmyId", 'isActive', "isActive") ORDER BY name) FROM "Directorate"), '[]'::jsonb),
        'orgUnits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', code, 'directorateId', "directorateId", 'isActive', "isActive") ORDER BY name) FROM "OrgUnit"), '[]'::jsonb)
    ) AS definition
)
INSERT INTO "PlanningOrganizationYear" ("year", "definition")
SELECT year, definition FROM years CROSS JOIN organization;

COMMIT;
