-- CreateEnum
CREATE TYPE "DocCompareStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "DocChangeKind" AS ENUM ('UNCHANGED', 'ADDED', 'REMOVED', 'MODIFIED', 'MOVED');

-- CreateEnum
CREATE TYPE "DocChangeReview" AS ENUM ('OPEN', 'CONFIRMED', 'DISMISSED');

-- CreateTable
CREATE TABLE "DocTempUpload" (
    "id" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "storageZone" "DocStorageZone" NOT NULL DEFAULT 'QUARANTINE',
    "classification" "DocumentClassification" NOT NULL DEFAULT 'INTERNAL',
    "scanStatus" "DocScanStatus" NOT NULL DEFAULT 'PENDING',
    "scanDetail" TEXT,
    "scannedAt" TIMESTAMP(3),
    "extractStatus" "DocExtractStatus" NOT NULL DEFAULT 'PENDING',
    "extractError" TEXT,
    "pageCount" INTEGER,
    "charCount" INTEGER,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocTempUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocTempChunk" (
    "id" TEXT NOT NULL,
    "tempUploadId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sectionPath" TEXT,
    "heading" TEXT,
    "page" INTEGER,
    "text" TEXT NOT NULL,

    CONSTRAINT "DocTempChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocComparison" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'DETERMINISTIC',
    "status" "DocCompareStatus" NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "sourceVersionId" TEXT,
    "sourceTempId" TEXT,
    "sourceLabel" TEXT NOT NULL,
    "targetVersionId" TEXT,
    "targetTempId" TEXT,
    "targetLabel" TEXT NOT NULL,
    "classification" "DocumentClassification" NOT NULL,
    "summary" JSONB,
    "contentPurgedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "DocComparison_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocComparisonChange" (
    "id" TEXT NOT NULL,
    "comparisonId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "DocChangeKind" NOT NULL,
    "sourcePath" TEXT,
    "sourceHeading" TEXT,
    "sourceText" TEXT,
    "targetPath" TEXT,
    "targetHeading" TEXT,
    "targetText" TEXT,
    "similarity" DOUBLE PRECISION,
    "ops" JSONB,
    "signals" TEXT[],
    "signalDetail" JSONB,
    "review" "DocChangeReview" NOT NULL DEFAULT 'OPEN',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "DocComparisonChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocTempUpload_storageKey_key" ON "DocTempUpload"("storageKey");

-- CreateIndex
CREATE INDEX "DocTempUpload_createdById_idx" ON "DocTempUpload"("createdById");

-- CreateIndex
CREATE INDEX "DocTempUpload_expiresAt_idx" ON "DocTempUpload"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocTempChunk_tempUploadId_seq_key" ON "DocTempChunk"("tempUploadId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "DocComparison_code_key" ON "DocComparison"("code");

-- CreateIndex
CREATE INDEX "DocComparison_createdById_createdAt_idx" ON "DocComparison"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "DocComparison_sourceTempId_idx" ON "DocComparison"("sourceTempId");

-- CreateIndex
CREATE INDEX "DocComparison_targetTempId_idx" ON "DocComparison"("targetTempId");

-- CreateIndex
CREATE INDEX "DocComparisonChange_comparisonId_kind_idx" ON "DocComparisonChange"("comparisonId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "DocComparisonChange_comparisonId_seq_key" ON "DocComparisonChange"("comparisonId", "seq");

-- AddForeignKey
ALTER TABLE "DocTempUpload" ADD CONSTRAINT "DocTempUpload_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocTempChunk" ADD CONSTRAINT "DocTempChunk_tempUploadId_fkey" FOREIGN KEY ("tempUploadId") REFERENCES "DocTempUpload"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparison" ADD CONSTRAINT "DocComparison_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparison" ADD CONSTRAINT "DocComparison_sourceVersionId_fkey" FOREIGN KEY ("sourceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparison" ADD CONSTRAINT "DocComparison_sourceTempId_fkey" FOREIGN KEY ("sourceTempId") REFERENCES "DocTempUpload"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparison" ADD CONSTRAINT "DocComparison_targetVersionId_fkey" FOREIGN KEY ("targetVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparison" ADD CONSTRAINT "DocComparison_targetTempId_fkey" FOREIGN KEY ("targetTempId") REFERENCES "DocTempUpload"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparisonChange" ADD CONSTRAINT "DocComparisonChange_comparisonId_fkey" FOREIGN KEY ("comparisonId") REFERENCES "DocComparison"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparisonChange" ADD CONSTRAINT "DocComparisonChange_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

