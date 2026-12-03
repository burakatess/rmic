-- ROLLBACK: 20261205100000_btik_planning
-- Uygulamadan ÖNCE pg_dump yedeği alınmış olmalı. Sıra: uygulamayı önceki sürüme döndür → bu betik →
-- `DELETE FROM "_prisma_migrations" WHERE migration_name = '20261205100000_btik_planning';`
-- Not: PostgreSQL enum değeri kaldırmayı desteklemez. Eklenen enum değerleri (BIMONTHLY, FOUR_MONTHLY,
-- CORRECTIVE, IN_REVIEW) kullanılmıyorsa zararsız kalır; kullanılıyorsa önce kayıtlar
-- eski değerlere çevrilmelidir (aşağıdaki kontrol sorguları 0 dönmeli).
--   SELECT count(*) FROM "Control" WHERE "frequency" IN ('BIMONTHLY','FOUR_MONTHLY') OR "nature" = 'CORRECTIVE';
--   SELECT count(*) FROM "ControlYearScope" WHERE "frequency" IN ('BIMONTHLY','FOUR_MONTHLY');
--   SELECT count(*) FROM "AnnualPlanDraft" WHERE "status" = 'IN_REVIEW';
BEGIN;
ALTER TABLE "Control" DROP CONSTRAINT IF EXISTS "Control_orgUnitId_fkey";
ALTER TABLE "Control" DROP CONSTRAINT IF EXISTS "Control_optimizationGroupId_fkey";
DROP INDEX IF EXISTS "Control_orgUnitId_idx";
ALTER TABLE "Control"
  DROP COLUMN IF EXISTS "areaCode", DROP COLUMN IF EXISTS "subAreaCode", DROP COLUMN IF EXISTS "kindCode",
  DROP COLUMN IF EXISTS "methodCode", DROP COLUMN IF EXISTS "priorityCode", DROP COLUMN IF EXISTS "technicalDepth",
  DROP COLUMN IF EXISTS "prepHours", DROP COLUMN IF EXISTS "execHours", DROP COLUMN IF EXISTS "evalHours",
  DROP COLUMN IF EXISTS "secondReviewHours", DROP COLUMN IF EXISTS "secondReviewRequired",
  DROP COLUMN IF EXISTS "automationPotential", DROP COLUMN IF EXISTS "automationType", DROP COLUMN IF EXISTS "automationDetail",
  DROP COLUMN IF EXISTS "orgUnitId", DROP COLUMN IF EXISTS "optimizationGroupId", DROP COLUMN IF EXISTS "validFrom",
  DROP COLUMN IF EXISTS "validTo", DROP COLUMN IF EXISTS "planningNote";
ALTER TABLE "ControlYearScope"
  DROP COLUMN IF EXISTS "technicalDepth", DROP COLUMN IF EXISTS "prepHours", DROP COLUMN IF EXISTS "execHours",
  DROP COLUMN IF EXISTS "evalHours", DROP COLUMN IF EXISTS "secondReviewHours", DROP COLUMN IF EXISTS "secondReviewRequired",
  DROP COLUMN IF EXISTS "priorityCode", DROP COLUMN IF EXISTS "plannedStartDate", DROP COLUMN IF EXISTS "plannedEndDate",
  DROP COLUMN IF EXISTS "planningNote", DROP COLUMN IF EXISTS "attributesSnapshot";
ALTER TABLE "AnnualPlanDraftItem"
  DROP COLUMN IF EXISTS "technicalDepth", DROP COLUMN IF EXISTS "prepHours", DROP COLUMN IF EXISTS "execHours",
  DROP COLUMN IF EXISTS "evalHours", DROP COLUMN IF EXISTS "secondReviewHours", DROP COLUMN IF EXISTS "secondReviewRequired",
  DROP COLUMN IF EXISTS "priorityCode", DROP COLUMN IF EXISTS "plannedStartDate", DROP COLUMN IF EXISTS "plannedEndDate",
  DROP COLUMN IF EXISTS "planningNote";
DROP TABLE IF EXISTS "ControlVersion", "OrgUnit", "ControlOptimizationGroup", "PlanningYear", "PlanningParameter",
  "Holiday", "PlanningTeamMember", "AnnualPlanRevision", "PlanningImportJob", "PlanningScenario";
COMMIT;
