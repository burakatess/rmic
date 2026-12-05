-- Geri alma: 20261220100000_planning_example_classifications'ın eklediği örnek kodları siler.
-- Herhangi bir kontrolde (Control veya yıllık envanter tanımı) kullanılan kod SİLİNMEZ.
DELETE FROM "PlanningParameter" p
WHERE p.year IN (SELECT a."entityId"::int FROM "AuditLog" a
                 WHERE a.action = 'PLANNING_PARAM_EXAMPLES_ADD' AND a."entityType" = 'PlanningYear' AND a."entityId" ~ '^\d+$')
  AND ((p."group" = 'ALAN' AND p.code ~ '^ALN\d{2}$') OR (p."group" = 'ALTALAN' AND p.code ~ '^ALT\d{4}$') OR (p."group" = 'YONTEM' AND p.code ~ '^YNT\d{2}$'))
  AND NOT EXISTS (SELECT 1 FROM "Control" c WHERE c."areaCode" = p.code OR c."subAreaCode" = p.code OR c."methodCode" = p.code)
  AND NOT EXISTS (SELECT 1 FROM "ControlInventoryYear" i WHERE i.year = p.year
                  AND (i.definition->>'areaCode' = p.code OR i.definition->>'subAreaCode' = p.code OR i.definition->>'methodCode' = p.code));
DELETE FROM "AuditLog" WHERE action = 'PLANNING_PARAM_EXAMPLES_ADD' AND "entityType" = 'PlanningYear';
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261220100000_planning_example_classifications';
