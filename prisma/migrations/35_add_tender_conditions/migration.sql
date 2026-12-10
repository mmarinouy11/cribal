-- COND: the objective conditions of each call, extracted once per tender and
-- shared by every company (global table, no companyId).
-- Additive only: one new, empty table with its indexes and a foreign key to
-- global_tenders."tenderId" — the PRIMARY KEY of global_tenders, so the
-- referenced column already has a unique index. No existing row is touched,
-- so it cannot fail on data. One transaction: any error rolls everything back.

BEGIN;

-- CreateTable
CREATE TABLE "tender_conditions" (
    "id" TEXT NOT NULL,
    "globalTenderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "schemaVersion" INTEGER NOT NULL,
    "sourceHash" TEXT,
    "summaryMd" TEXT,
    "data" JSONB,
    "error" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tender_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tender_conditions_globalTenderId_key" ON "tender_conditions"("globalTenderId");

-- CreateIndex
CREATE INDEX "tender_conditions_status_idx" ON "tender_conditions"("status");

-- AddForeignKey
ALTER TABLE "tender_conditions" ADD CONSTRAINT "tender_conditions_globalTenderId_fkey" FOREIGN KEY ("globalTenderId") REFERENCES "global_tenders"("tenderId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed statuses (the app validates too).
ALTER TABLE "tender_conditions" ADD CONSTRAINT "tender_conditions_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'READY', 'NO_DOCUMENTS', 'FAILED'));

COMMIT;
