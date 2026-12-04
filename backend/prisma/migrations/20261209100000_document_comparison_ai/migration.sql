-- CreateEnum
CREATE TYPE "DocAiRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "DocComparisonChange" ADD COLUMN     "aiCategory" TEXT,
ADD COLUMN     "aiExplanation" TEXT,
ADD COLUMN     "aiQuote" TEXT,
ADD COLUMN     "aiQuoteVerified" BOOLEAN,
ADD COLUMN     "aiRunId" TEXT,
ADD COLUMN     "aiSeverity" TEXT;

-- CreateTable
CREATE TABLE "DocComparisonAiRun" (
    "id" TEXT NOT NULL,
    "comparisonId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "status" "DocAiRunStatus" NOT NULL DEFAULT 'QUEUED',
    "model" TEXT,
    "external" BOOLEAN NOT NULL,
    "sentChanges" INTEGER NOT NULL DEFAULT 0,
    "skippedChanges" INTEGER NOT NULL DEFAULT 0,
    "sentChars" INTEGER NOT NULL DEFAULT 0,
    "maskedCounts" JSONB,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "DocComparisonAiRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocComparisonAiRun_comparisonId_createdAt_idx" ON "DocComparisonAiRun"("comparisonId", "createdAt");

-- AddForeignKey
ALTER TABLE "DocComparisonChange" ADD CONSTRAINT "DocComparisonChange_aiRunId_fkey" FOREIGN KEY ("aiRunId") REFERENCES "DocComparisonAiRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparisonAiRun" ADD CONSTRAINT "DocComparisonAiRun_comparisonId_fkey" FOREIGN KEY ("comparisonId") REFERENCES "DocComparison"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocComparisonAiRun" ADD CONSTRAINT "DocComparisonAiRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

