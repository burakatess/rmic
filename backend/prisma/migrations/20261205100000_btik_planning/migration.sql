-- BTİK Yıllık Planlama ve Kapasite entegrasyonu (2026-12).
-- YALNIZ EKLEME: yeni tablolar, nullable kolonlar, enum değerleri. Mevcut veri silinmez/değişmez.
-- Geri alma: down.sql (aynı klasör).

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AnnualPlanDraftStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ControlFrequency" ADD VALUE IF NOT EXISTS 'BIMONTHLY';
ALTER TYPE "ControlFrequency" ADD VALUE IF NOT EXISTS 'FOUR_MONTHLY';

-- AlterEnum
ALTER TYPE "ControlNature" ADD VALUE IF NOT EXISTS 'CORRECTIVE';


-- AlterTable
ALTER TABLE "AnnualPlanDraftItem" ADD COLUMN     "evalHours" DOUBLE PRECISION,
ADD COLUMN     "execHours" DOUBLE PRECISION,
ADD COLUMN     "plannedEndDate" TIMESTAMP(3),
ADD COLUMN     "plannedStartDate" TIMESTAMP(3),
ADD COLUMN     "planningNote" TEXT,
ADD COLUMN     "prepHours" DOUBLE PRECISION,
ADD COLUMN     "priorityCode" TEXT,
ADD COLUMN     "secondReviewHours" DOUBLE PRECISION,
ADD COLUMN     "secondReviewRequired" BOOLEAN,
ADD COLUMN     "technicalDepth" INTEGER;

-- AlterTable
ALTER TABLE "Control" ADD COLUMN     "areaCode" TEXT,
ADD COLUMN     "automationDetail" JSONB,
ADD COLUMN     "automationPotential" TEXT,
ADD COLUMN     "automationType" TEXT,
ADD COLUMN     "evalHours" DOUBLE PRECISION,
ADD COLUMN     "execHours" DOUBLE PRECISION,
ADD COLUMN     "kindCode" TEXT,
ADD COLUMN     "methodCode" TEXT,
ADD COLUMN     "optimizationGroupId" TEXT,
ADD COLUMN     "orgUnitId" TEXT,
ADD COLUMN     "planningNote" TEXT,
ADD COLUMN     "prepHours" DOUBLE PRECISION,
ADD COLUMN     "priorityCode" TEXT,
ADD COLUMN     "secondReviewHours" DOUBLE PRECISION,
ADD COLUMN     "secondReviewRequired" BOOLEAN,
ADD COLUMN     "subAreaCode" TEXT,
ADD COLUMN     "technicalDepth" INTEGER,
ADD COLUMN     "validFrom" TIMESTAMP(3),
ADD COLUMN     "validTo" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ControlYearScope" ADD COLUMN     "attributesSnapshot" JSONB,
ADD COLUMN     "evalHours" DOUBLE PRECISION,
ADD COLUMN     "execHours" DOUBLE PRECISION,
ADD COLUMN     "plannedEndDate" TIMESTAMP(3),
ADD COLUMN     "plannedStartDate" TIMESTAMP(3),
ADD COLUMN     "planningNote" TEXT,
ADD COLUMN     "prepHours" DOUBLE PRECISION,
ADD COLUMN     "priorityCode" TEXT,
ADD COLUMN     "secondReviewHours" DOUBLE PRECISION,
ADD COLUMN     "secondReviewRequired" BOOLEAN,
ADD COLUMN     "technicalDepth" INTEGER;

-- CreateTable
CREATE TABLE "ControlVersion" (
    "id" TEXT NOT NULL,
    "controlId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changeNote" TEXT,
    "changedKeys" TEXT[],
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ControlVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrgUnit" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "directorateId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ControlOptimizationGroup" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currentState" TEXT,
    "opportunity" TEXT,
    "proposal" TEXT,
    "synergyRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "difficulty" TEXT,
    "dependency" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ControlOptimizationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanningYear" (
    "year" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "copiedFromYear" INTEGER,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanningYear_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "PlanningParameter" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "group" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parentCode" TEXT,
    "value" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanningParameter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "halfDay" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanningTeamMember" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "roleTitle" TEXT,
    "dailyHours" DOUBLE PRECISION,
    "leaveDays" DOUBLE PRECISION,
    "trainingDays" DOUBLE PRECISION,
    "meetingRate" DOUBLE PRECISION,
    "adminRate" DOUBLE PRECISION,
    "otherRate" DOUBLE PRECISION,
    "reserveRate" DOUBLE PRECISION,
    "expertiseCodes" TEXT[],
    "areaCodes" TEXT[],
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanningTeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnualPlanRevision" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "revisionNo" INTEGER NOT NULL,
    "draftRevision" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "items" JSONB NOT NULL,
    "totals" JSONB NOT NULL,
    "parameterSnapshot" JSONB NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnualPlanRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanningImportJob" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER,
    "fileName" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "rows" JSONB NOT NULL,
    "error" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanningImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanningScenario" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanningScenario_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ControlVersion_controlId_version_key" ON "ControlVersion"("controlId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "OrgUnit_code_key" ON "OrgUnit"("code");

-- CreateIndex
CREATE INDEX "OrgUnit_isActive_idx" ON "OrgUnit"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "OrgUnit_directorateId_name_key" ON "OrgUnit"("directorateId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ControlOptimizationGroup_code_key" ON "ControlOptimizationGroup"("code");

-- CreateIndex
CREATE INDEX "PlanningParameter_year_group_idx" ON "PlanningParameter"("year", "group");

-- CreateIndex
CREATE UNIQUE INDEX "PlanningParameter_year_group_code_key" ON "PlanningParameter"("year", "group", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_date_key" ON "Holiday"("date");

-- CreateIndex
CREATE INDEX "PlanningTeamMember_userId_idx" ON "PlanningTeamMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanningTeamMember_year_userId_key" ON "PlanningTeamMember"("year", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "AnnualPlanRevision_year_revisionNo_key" ON "AnnualPlanRevision"("year", "revisionNo");

-- CreateIndex
CREATE INDEX "PlanningImportJob_createdById_idx" ON "PlanningImportJob"("createdById");

-- CreateIndex
CREATE INDEX "PlanningImportJob_fileHash_idx" ON "PlanningImportJob"("fileHash");

-- CreateIndex
CREATE INDEX "PlanningScenario_year_idx" ON "PlanningScenario"("year");

-- CreateIndex
CREATE INDEX "Control_orgUnitId_idx" ON "Control"("orgUnitId");

-- AddForeignKey
ALTER TABLE "Control" ADD CONSTRAINT "Control_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "OrgUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Control" ADD CONSTRAINT "Control_optimizationGroupId_fkey" FOREIGN KEY ("optimizationGroupId") REFERENCES "ControlOptimizationGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ControlVersion" ADD CONSTRAINT "ControlVersion_controlId_fkey" FOREIGN KEY ("controlId") REFERENCES "Control"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrgUnit" ADD CONSTRAINT "OrgUnit_directorateId_fkey" FOREIGN KEY ("directorateId") REFERENCES "Directorate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "PlanningTeamMember" ADD CONSTRAINT "PlanningTeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Veri geçişi: mevcut kontrollerin güncel sürümü için tek ControlVersion satırı (mevcut kolonların
-- birebir kopyası — değer uydurulmaz). Planlama alanları boş kalır, eksik veri raporunda listelenir.
INSERT INTO "ControlVersion" ("id", "controlId", "version", "snapshot", "changeNote", "changedKeys", "validFrom", "createdAt")
SELECT 'cvm_' || c."id", c."id", c."version",
       jsonb_build_object(
         'name', c."name", 'description', c."description", 'type', c."type", 'nature', c."nature",
         'automation', c."automation", 'frequency', c."frequency", 'status', c."status",
         'directorateId', c."directorateId", 'gmy', c."gmy", 'mehaz', c."mehaz",
         'testSteps', c."testSteps", 'selectedMonths', to_jsonb(c."selectedMonths")
       ),
       'Geçiş: planlama entegrasyonu öncesi mevcut sürüm', ARRAY[]::TEXT[], c."updatedAt", CURRENT_TIMESTAMP
FROM "Control" c
ON CONFLICT ("controlId", "version") DO NOTHING;
