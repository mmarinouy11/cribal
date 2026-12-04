-- M5: subscriptions (plan, trial, manual activation; no payments yet).
-- Additive: three new enums and a new table. Runs at container start, so it
-- must not be able to fail on data: the backfill only inserts, skips any
-- organization that already has a subscription (NOT EXISTS + ON CONFLICT DO
-- NOTHING), maps every OrgKind explicitly, and uses deterministic ids
-- (md5(...)::uuid, as in migration 32 — no gen_random_uuid dependency). One
-- transaction: any error rolls everything back.
--
-- Every existing organization gets a 3-month courtesy trial: TRIALING until
-- 2027-03-04 15:00 UTC (12:00 Montevideo), courtesy = true.

BEGIN;

-- CreateEnum
CREATE TYPE "PlanCode" AS ENUM ('EMPRESA', 'SOCIO', 'SOCIO_RED');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'EXPIRED', 'CANCELED');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'ANNUAL');

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "plan" "PlanCode" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "trialEndsAt" TIMESTAMP(3),
    "trialExtendedAt" TIMESTAMP(3),
    "billingCycle" "BillingCycle",
    "currentPeriodEnd" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "courtesy" BOOLEAN NOT NULL DEFAULT false,
    "reminder7SentAt" TIMESTAMP(3),
    "reminder3SentAt" TIMESTAMP(3),
    "reminder1SentAt" TIMESTAMP(3),
    "expiredNoticeSentAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_organizationId_key" ON "subscriptions"("organizationId");

-- CreateIndex
CREATE INDEX "subscriptions_status_idx" ON "subscriptions"("status");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: one courtesy subscription per existing organization.
INSERT INTO "subscriptions" ("id", "organizationId", "plan", "status", "trialEndsAt", "courtesy", "createdAt", "updatedAt")
SELECT
  md5('subscription:' || o."id")::uuid::text,
  o."id",
  (CASE o."kind"
     WHEN 'EMPRESA' THEN 'EMPRESA'
     WHEN 'SOCIO' THEN 'SOCIO'
     ELSE 'SOCIO_RED'
   END)::"PlanCode",
  'TRIALING'::"SubscriptionStatus",
  TIMESTAMP '2027-03-04 15:00:00',
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "organizations" o
WHERE NOT EXISTS (SELECT 1 FROM "subscriptions" s WHERE s."organizationId" = o."id")
ON CONFLICT ("organizationId") DO NOTHING;

COMMIT;
