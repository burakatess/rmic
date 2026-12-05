BEGIN;

LOCK TABLE "RecordCounter", "Control", "ControlYearScope", "ControlTest", "CodeAlias" IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE control_code_changes ON COMMIT DROP AS
WITH candidates AS (
    SELECT id, "controlId" AS old_code, "createdAt",
           CASE WHEN "controlId" ~ '^BTK[.-][0-9]{4,}$'
                THEN replace("controlId", '.', '-') END AS candidate
    FROM "Control"
), ranked AS (
    SELECT *, row_number() OVER (
        PARTITION BY candidate ORDER BY (old_code = candidate) DESC, "createdAt", id
    ) AS preference
    FROM candidates
), sequence_floor AS (
    SELECT greatest(
        coalesce((SELECT value FROM "RecordCounter" WHERE scope = 'control-code'), 0),
        coalesce((SELECT max(substring(candidate FROM 5)::bigint) FROM candidates), 0),
        coalesce((SELECT max(substring("oldCode" FROM 5)::bigint) FROM "CodeAlias"
                  WHERE "entityType" = 'CONTROL' AND "oldCode" ~ '^BTK[.-][0-9]{4,}$'), 0)
    ) AS value
), numbered AS (
    SELECT ranked.*, sequence_floor.value + count(*) FILTER (
        WHERE candidate IS NULL OR preference > 1
    ) OVER (ORDER BY "createdAt", id) AS allocated
    FROM ranked CROSS JOIN sequence_floor
)
SELECT id, old_code, CASE WHEN candidate IS NOT NULL AND preference = 1 THEN candidate
    ELSE 'BTK-' || lpad(allocated::text, greatest(4, length(allocated::text)), '0') END AS new_code
FROM numbered;

CREATE TEMP TABLE scope_code_changes ON COMMIT DROP AS
SELECT s.id, s.code AS old_code, s.year || '-' || c.new_code AS new_code
FROM "ControlYearScope" s JOIN control_code_changes c ON c.id = s."controlId";

CREATE TEMP TABLE test_code_changes ON COMMIT DROP AS
WITH candidates AS (
    SELECT t.id, t."testNo" AS old_code, t."controlId", t."plannedDate", t."createdAt",
           coalesce(s.year, t.year, extract(year FROM t."plannedDate")::int) AS year,
           c.new_code AS control_code,
           substring(t."testNo" FROM '^[0-9]{4}[.-]BTK[.-][0-9]{4,}[.-]T([1-9][0-9]*)$')::bigint AS candidate
    FROM "ControlTest" t
    JOIN control_code_changes c ON c.id = t."controlId"
    LEFT JOIN "ControlYearScope" s ON s.id = t."scopeId"
), ranked AS (
    SELECT *, row_number() OVER (
        PARTITION BY "controlId", year, candidate
        ORDER BY (old_code = year || '-' || control_code || '-T' || candidate) DESC, "plannedDate", "createdAt", id
    ) AS preference
    FROM candidates
), numbered AS (
    SELECT ranked.*, greatest(
        coalesce(counter.value, 0),
        coalesce(max(candidate) OVER (PARTITION BY "controlId", year), 0)
    ) + count(*) FILTER (WHERE candidate IS NULL OR preference > 1) OVER (
        PARTITION BY "controlId", year ORDER BY "plannedDate", "createdAt", id
    ) AS allocated
    FROM ranked LEFT JOIN "RecordCounter" counter ON counter.scope = 'test-code:' || ranked."controlId" || ':' || ranked.year
), sequences AS (
    SELECT *, CASE WHEN candidate IS NOT NULL AND preference = 1 THEN candidate ELSE allocated END AS sequence
    FROM numbered
)
SELECT id, old_code, "controlId", year, sequence, year || '-' || control_code || '-T' || sequence AS new_code
FROM sequences;

CREATE TEMP TABLE code_changes ON COMMIT DROP AS
SELECT 'CONTROL' AS entity_type, id, old_code, new_code FROM control_code_changes
UNION ALL SELECT 'CONTROL_SCOPE', id, old_code, new_code FROM scope_code_changes
UNION ALL SELECT 'CONTROL_TEST', id, old_code, new_code FROM test_code_changes;

-- Aliases are historical ownership records. Never silently reassign one to a different entity.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM code_changes c JOIN "CodeAlias" a ON a."entityType" = c.entity_type
            AND a."oldCode" IN (c.old_code, c.new_code)
        WHERE a."entityId" <> c.id
    ) THEN
        RAISE EXCEPTION 'Kod geçmişinde çakışan sahiplik bulundu. CodeAlias eşleştirmelerini doğrulayın.';
    END IF;
END $$;

UPDATE "CodeAlias" a SET "newCode" = c.new_code FROM code_changes c
WHERE a."entityType" = c.entity_type AND a."entityId" = c.id AND a."newCode" IS DISTINCT FROM c.new_code;

INSERT INTO "CodeAlias" (id, "entityType", "entityId", "oldCode", "newCode")
SELECT 'hyphen:' || entity_type || ':' || id, entity_type, id, old_code, new_code FROM code_changes
WHERE old_code IS NOT NULL AND old_code <> new_code
ON CONFLICT ("entityType", "oldCode") DO NOTHING;

-- Move changed scope and test codes out of the final namespace before applying the new codes.
UPDATE "ControlYearScope" s SET code = 'migration:' || s.id FROM scope_code_changes c
WHERE s.id = c.id AND s.code IS NOT NULL AND s.code <> c.new_code;
UPDATE "ControlTest" t SET "testNo" = 'migration:' || t.id FROM test_code_changes c
WHERE t.id = c.id AND t."testNo" <> c.new_code;

UPDATE "Control" c SET "controlId" = m.new_code FROM control_code_changes m
WHERE c.id = m.id AND c."controlId" <> m.new_code;
UPDATE "ControlYearScope" s SET code = c.new_code FROM scope_code_changes c
WHERE s.id = c.id AND s.code IS DISTINCT FROM c.new_code;
UPDATE "ControlTest" t SET "testNo" = c.new_code FROM test_code_changes c
WHERE t.id = c.id AND t."testNo" <> c.new_code;

INSERT INTO "RecordCounter" (scope, value, "updatedAt")
SELECT 'control-code', max(substring(new_code FROM 5)::int), now()
FROM control_code_changes HAVING count(*) > 0
ON CONFLICT (scope) DO UPDATE SET value = greatest("RecordCounter".value, excluded.value), "updatedAt" = now();

INSERT INTO "RecordCounter" (scope, value, "updatedAt")
SELECT 'test-code:' || "controlId" || ':' || year, max(sequence)::int, now()
FROM test_code_changes GROUP BY "controlId", year
ON CONFLICT (scope) DO UPDATE SET value = greatest("RecordCounter".value, excluded.value), "updatedAt" = now();

DO $$
BEGIN
    IF (SELECT count(*) FROM "Control") <> (SELECT count(*) FROM control_code_changes)
        OR (SELECT count(*) FROM "ControlYearScope") <> (SELECT count(*) FROM scope_code_changes)
        OR (SELECT count(*) FROM "ControlTest") <> (SELECT count(*) FROM test_code_changes) THEN
        RAISE EXCEPTION 'Kontrol kodu dönüşümü sonrasında kayıt sayısı uyuşmuyor.';
    END IF;
END $$;

COMMIT;
