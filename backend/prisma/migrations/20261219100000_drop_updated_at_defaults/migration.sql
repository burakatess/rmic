-- 20261212 ve 20261217 migration'ları ilk doldurma için "updatedAt" sütununa varsayılan koymuştu;
-- schema.prisma (@updatedAt) varsayılan tanımlamaz. Şema sapmasını kapatır, veriye dokunmaz.
ALTER TABLE "ControlInventoryYear" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "PlanningOrganizationYear" ALTER COLUMN "updatedAt" DROP DEFAULT;
