-- Geri alma: Aşama 4 AI analizi (yalnız bu göçün eklediği nesneler)
ALTER TABLE "DocComparisonChange" DROP CONSTRAINT IF EXISTS "DocComparisonChange_aiRunId_fkey";
ALTER TABLE "DocComparisonChange"
  DROP COLUMN IF EXISTS "aiRunId", DROP COLUMN IF EXISTS "aiSeverity", DROP COLUMN IF EXISTS "aiCategory",
  DROP COLUMN IF EXISTS "aiExplanation", DROP COLUMN IF EXISTS "aiQuote", DROP COLUMN IF EXISTS "aiQuoteVerified";
DROP TABLE IF EXISTS "DocComparisonAiRun";
DROP TYPE IF EXISTS "DocAiRunStatus";
