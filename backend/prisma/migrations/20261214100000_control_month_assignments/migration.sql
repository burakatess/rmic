BEGIN;
ALTER TABLE "AnnualPlanDraftItem" ADD COLUMN "monthAssignments" JSONB;
ALTER TABLE "ControlYearScope" ADD COLUMN "monthAssignments" JSONB;
COMMIT;
