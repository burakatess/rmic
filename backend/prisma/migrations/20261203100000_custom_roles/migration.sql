-- Özel roller: yerleşik rol işareti + özel rolün dayandığı temel rol.
--   isSystem = true  → kodda kurallara bağlı yerleşik rol; ekrandan silinemez.
--   baseRole         → özel rol, rol adına bakan kurallarda (@Roles, onaycı listeleri) bu rol gibi davranır.
-- Ayrıca Görüntüleyici (VIEWER) rolü kaldırılır (kullanıcı kararı 2026-11-30). Kullanıcısı varsa
-- SİLİNMEZ; özel role dönüştürülür (isSystem=false) ve ekrandan, kullanıcıları taşındıktan sonra silinebilir.

ALTER TABLE "Role" ADD COLUMN "isSystem" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Role" ADD COLUMN "baseRole" TEXT;

UPDATE "Role" SET "isSystem" = true
WHERE name IN ('SYSTEM_ADMIN', 'RISK_CONTROL_MANAGER', 'AUDITOR', 'AUDITEE', 'RISK_ANALYST', 'IKS_MANAGER', 'IKS_EMPLOYEE');

WITH del AS (
    DELETE FROM "Role" r
    WHERE r.name = 'VIEWER' AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."roleId" = r.id)
    RETURNING r.id, r.name, r.permissions
)
INSERT INTO "AuditLog" ("id", "action", "entityType", "entityId", "oldValue", "newValue", "actorType", "createdAt")
SELECT 'role_' || md5(random()::text || clock_timestamp()::text || del.id), 'ROLE_DELETE', 'Role', del.id,
       jsonb_build_object('name', del.name, 'permissions', del.permissions),
       jsonb_build_object('migration', '2026-12-custom-roles', 'reason', 'Kullanılmayan Görüntüleyici rolü kaldırıldı'),
       'SYSTEM', now()
FROM del;
