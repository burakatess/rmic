-- Risk Analisti "riskte kurum geneli" olarak tanımlı olduğu halde `risk:view` almıyordu: Risk Yönetimi
-- menüsü (Risk Envanteri, Simülasyon, aktarım talepleri) bu role hiç açılmıyordu. Ayrıca simülasyon
-- izni (risk:sim:*) verilen ama risk:view almayan roller "yetkili görünüp" hiçbir şey göremiyordu.
--
--   1) RISK_ANALYST → risk:view, risk:sim:view/create/edit, scope:org:risk (system-roles.ts ile hizalı).
--      Envantere aktarma (risk:sim:transfer) VARSAYILAN verilmez; Rol Yönetimi'nden açıkça eklenir.
--   2) risk:sim:* / risk:directorate:change taşıyıp risk:view'i olmayan HER role risk:view eklenir
--      (artık rol kaydında da otomatik eklenir — permission-catalog.ts::withPrerequisites).
--
-- Idempotent: izin zaten varsa ya da `*` / `risk:*` / `scope:*` jokeriyle kapsanıyorsa eklenmez.
-- Her ekleme AuditLog'a PERMISSION_MIGRATION olarak yazılır.

WITH analyst(perm) AS (
    VALUES ('risk:view'), ('risk:sim:view'), ('risk:sim:create'), ('risk:sim:edit'), ('scope:org:risk')
),
todo_analyst AS (
    SELECT r.id AS role_id, r.name AS role_name, a.perm
    FROM "Role" r CROSS JOIN analyst a
    WHERE r.name = 'RISK_ANALYST' AND jsonb_typeof(r.permissions) = 'array'
      AND NOT (r.permissions @> to_jsonb('*'::text)
            OR r.permissions @> to_jsonb(split_part(a.perm, ':', 1) || ':*')
            OR r.permissions @> to_jsonb(a.perm))
),
todo_prereq AS (
    SELECT r.id AS role_id, r.name AS role_name, 'risk:view'::text AS perm
    FROM "Role" r
    WHERE r.name <> 'RISK_ANALYST' AND jsonb_typeof(r.permissions) = 'array'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(r.permissions) p
                  WHERE p LIKE 'risk:sim:%' OR p = 'risk:directorate:change')
      AND NOT (r.permissions @> to_jsonb('*'::text)
            OR r.permissions @> to_jsonb('risk:*'::text)
            OR r.permissions @> to_jsonb('risk:view'::text))
),
agg AS (
    SELECT role_id, role_name, jsonb_agg(perm ORDER BY perm) AS added
    FROM (SELECT * FROM todo_analyst UNION ALL SELECT * FROM todo_prereq) t
    GROUP BY role_id, role_name
),
upd AS (
    UPDATE "Role" r
    SET permissions = r.permissions || agg.added
    FROM agg
    WHERE r.id = agg.role_id
    RETURNING r.id, r.name, agg.added
)
INSERT INTO "AuditLog" ("id", "action", "entityType", "entityId", "newValue", "actorType", "createdAt")
SELECT 'perm_' || md5(random()::text || clock_timestamp()::text || upd.id), 'PERMISSION_MIGRATION', 'Role', upd.id,
       jsonb_build_object('migration', '2026-12-risk-analyst-risk-view', 'role', upd.name, 'added', upd.added),
       'SYSTEM', now()
FROM upd;
