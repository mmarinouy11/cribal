-- M3: every company belongs to an organization (company_configs.organizationId
-- becomes NOT NULL). Runs at container start, so it must not be able to fail on
-- data: any company still without an organization first gets its own EMPRESA
-- organization (named after the company) and its users become OWNERs of it —
-- the same shape the backfill script produced. On clean data (production
-- after the backfill) every statement below touches 0 rows except the final
-- ALTER. One transaction: any error rolls everything back.
--
-- Ids use md5(...)::uuid rather than gen_random_uuid() so this works on every
-- PostgreSQL version (gen_random_uuid is built in only from PG 13; a missing
-- function would fail at plan time even with 0 rows to insert).

BEGIN;

CREATE TEMP TABLE "m32_orphan_companies" ON COMMIT DROP AS
SELECT
  c."id" AS "companyId",
  c."companyName" AS "name",
  md5(random()::text || clock_timestamp()::text || c."id")::uuid::text AS "organizationId"
FROM "company_configs" c
WHERE c."organizationId" IS NULL;

INSERT INTO "organizations" ("id", "name", "kind", "createdAt", "updatedAt")
SELECT o."organizationId", o."name", 'EMPRESA', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "m32_orphan_companies" o;

UPDATE "company_configs" c
SET "organizationId" = o."organizationId"
FROM "m32_orphan_companies" o
WHERE c."id" = o."companyId" AND c."organizationId" IS NULL;

INSERT INTO "memberships" ("userId", "organizationId", "role", "scope", "createdAt")
SELECT u."id", o."organizationId", 'OWNER', 'ALL', CURRENT_TIMESTAMP
FROM "users" u
JOIN "m32_orphan_companies" o ON o."companyId" = u."companyId"
ON CONFLICT ("userId", "organizationId") DO NOTHING;

-- AlterTable
ALTER TABLE "company_configs" ALTER COLUMN "organizationId" SET NOT NULL;

COMMIT;
