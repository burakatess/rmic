-- ROLLBACK: 20261206100000_document_management
-- Uygulamadan ÖNCE pg_dump yedeği alınmış olmalı. Doküman meta verisi silinir; dosyalar depolama alanında
-- (backend/uploads/documents) kalır — ayrıca arşivlenmeli. Sıra: uygulamayı önceki sürüme döndür → bu betik →
-- `DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206100000_document_management';`
BEGIN;
DROP TABLE IF EXISTS "DocumentChunk", "DocumentAccess", "DocJob", "DocSetting" CASCADE;
ALTER TABLE IF EXISTS "Document" DROP CONSTRAINT IF EXISTS "Document_currentVersionId_fkey";
DROP TABLE IF EXISTS "DocumentVersion", "Document" CASCADE;
DROP TYPE IF EXISTS "DocumentClassification", "DocumentStatus", "DocumentType", "DocScanStatus",
  "DocExtractStatus", "DocStorageZone", "DocJobStatus";
COMMIT;
