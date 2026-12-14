BEGIN;

CREATE TABLE "ControlPlanningOccurrence" (
    "id" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    CONSTRAINT "ControlPlanningOccurrence_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ControlPlanningOccurrence_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "ControlYearScope"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ControlPlanningOccurrence_scopeId_periodKey_key" ON "ControlPlanningOccurrence"("scopeId", "periodKey");

ALTER TABLE "ControlTest" ADD COLUMN "planningOccurrenceId" TEXT;
ALTER TABLE "ControlTest" ADD COLUMN "testSequence" INTEGER;

INSERT INTO "ControlPlanningOccurrence" (id, "scopeId", "periodKey")
SELECT 'occurrence:' || t.id, t."scopeId", t."periodKey"
FROM "ControlTest" t WHERE t."scopeId" IS NOT NULL AND t."periodKey" IS NOT NULL;

UPDATE "ControlTest" SET "planningOccurrenceId" = 'occurrence:' || id
WHERE "scopeId" IS NOT NULL AND "periodKey" IS NOT NULL;

UPDATE "ControlTest" SET "testSequence" = substring("testNo" FROM '-T([1-9][0-9]*)$')::integer
WHERE "testNo" ~ '^[0-9]{4}-BTK-[0-9]{4,}-T[1-9][0-9]*$'
  AND "year" = substring("testNo" FROM 1 FOR 4)::integer;

ALTER TABLE "ControlTest" ADD CONSTRAINT "ControlTest_planningOccurrenceId_fkey"
    FOREIGN KEY ("planningOccurrenceId") REFERENCES "ControlPlanningOccurrence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ControlTest_planningOccurrenceId_key" ON "ControlTest"("planningOccurrenceId");
CREATE UNIQUE INDEX "ControlTest_controlId_year_testSequence_key" ON "ControlTest"("controlId", "year", "testSequence");

ALTER TABLE "AnnualPlanDraftItem" ADD COLUMN "appliedAt" TIMESTAMP(3);

COMMIT;
