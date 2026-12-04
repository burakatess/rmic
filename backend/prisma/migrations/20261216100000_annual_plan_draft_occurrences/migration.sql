BEGIN;

CREATE TABLE "AnnualPlanDraftOccurrence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "draftItemId" TEXT NOT NULL REFERENCES "AnnualPlanDraftItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "slot" INTEGER NOT NULL,
    "periodKey" TEXT NOT NULL,
    "plannedDate" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE ("draftItemId", "slot")
);

-- Apply the existing calendar rules to persisted drafts. Use operational identity
-- where the draft's period already has a test.
WITH source AS (
    SELECT i.*, d.year, s.id AS scope_id,
        coalesce(i.frequency, s.frequency, (a.definition->>'frequency')::"ControlFrequency", c.frequency)::text AS effective_frequency,
        coalesce(i."referenceMonth", s."referenceMonth") AS ref,
        coalesce(i."controlDate", s."controlDate", (a.definition->>'controlDate')::timestamp, c."controlDate") AS control_date,
        coalesce(nullif(i."selectedMonths", '{}'), nullif(s."selectedMonths", '{}'), c."selectedMonths") AS months
    FROM "AnnualPlanDraftItem" i JOIN "AnnualPlanDraft" d ON d.id = i."draftId"
    JOIN "Control" c ON c.id = i."controlId"
    LEFT JOIN "ControlYearScope" s ON s."controlId" = c.id AND s.year = d.year AND s.status = 'ACTIVE'
    LEFT JOIN "ControlInventoryYear" a ON a."controlId" = c.id AND a.year = d.year
    WHERE i."inScope"
), schedule AS (
    SELECT *, CASE effective_frequency WHEN 'BIMONTHLY' THEN 2 WHEN 'QUARTERLY' THEN 3
        WHEN 'FOUR_MONTHLY' THEN 4 WHEN 'SEMI_ANNUAL' THEN 6 WHEN 'ANNUAL' THEN 12 ELSE 1 END AS stride
    FROM source
), dates AS (
    SELECT s.*, m,
        CASE WHEN effective_frequency = 'AD_HOC' THEN 'ADHOC'
            WHEN ref IS NULL AND effective_frequency = 'ANNUAL' THEN 'YEAR'
            WHEN ref IS NULL AND effective_frequency = 'SEMI_ANNUAL' THEN 'H' || (m / stride)
            WHEN ref IS NULL AND effective_frequency = 'QUARTERLY' THEN 'Q' || (m / stride)
            ELSE 'M' || lpad(m::text, 2, '0') END AS period_key,
        (make_date(year, m, 1) + interval '1 month - 1 day')::date AS month_end
    FROM schedule s CROSS JOIN LATERAL generate_series(1, 12) m
    WHERE (effective_frequency <> 'AD_HOC' AND mod(m - coalesce(ref, stride), stride) = 0)
        OR (effective_frequency = 'AD_HOC' AND m = coalesce(extract(month FROM control_date)::int,
            array_position(ARRAY['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'], months[1]), 12))
), periods AS (
    SELECT *, row_number() OVER (PARTITION BY id ORDER BY m)::int AS slot,
        CASE WHEN effective_frequency = 'AD_HOC' AND control_date IS NOT NULL THEN control_date
             ELSE month_end - greatest(extract(isodow FROM month_end)::int - 5, 0) END AS planned
    FROM dates
)
INSERT INTO "AnnualPlanDraftOccurrence" ("id", "draftItemId", "slot", "periodKey", "plannedDate", "active")
SELECT coalesce(o.id, 'draft-occurrence:' || p.id || ':' || p.slot),
    p.id, p.slot, p.period_key, p.planned,
    (p."plannedStartDate" IS NULL OR p.planned::date >= p."plannedStartDate"::date)
    AND (p."plannedEndDate" IS NULL OR p.planned::date <= p."plannedEndDate"::date)
FROM periods p LEFT JOIN "ControlPlanningOccurrence" o ON o."scopeId" = p.scope_id AND o."periodKey" = p.period_key;

COMMIT;
