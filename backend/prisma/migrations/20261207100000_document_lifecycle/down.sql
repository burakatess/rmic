-- ROLLBACK: 20261207100000_document_lifecycle (önce pg_dump yedeği). Sonra:
-- DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207100000_document_lifecycle';
BEGIN;
ALTER TABLE "Document"
  DROP CONSTRAINT IF EXISTS "Document_submittedById_fkey", DROP CONSTRAINT IF EXISTS "Document_approvedById_fkey",
  DROP CONSTRAINT IF EXISTS "Document_rejectedById_fkey", DROP CONSTRAINT IF EXISTS "Document_archivedById_fkey",
  DROP COLUMN IF EXISTS "submittedById", DROP COLUMN IF EXISTS "submittedAt", DROP COLUMN IF EXISTS "submitNote",
  DROP COLUMN IF EXISTS "approvedById", DROP COLUMN IF EXISTS "approvedAt", DROP COLUMN IF EXISTS "publishedAt",
  DROP COLUMN IF EXISTS "publishedVersionNo", DROP COLUMN IF EXISTS "rejectedById", DROP COLUMN IF EXISTS "rejectedAt",
  DROP COLUMN IF EXISTS "rejectionReason", DROP COLUMN IF EXISTS "archivedById", DROP COLUMN IF EXISTS "archivedAt",
  DROP COLUMN IF EXISTS "archiveReason";
COMMIT;
