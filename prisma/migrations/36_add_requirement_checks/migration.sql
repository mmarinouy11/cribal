-- PROP1: the company's compliance checklist — its progress on each requirement
-- of the call's pliego (tender_conditions.data.requirements[].key).
-- Additive only: one new, empty table with its indexes, foreign keys and CHECK
-- constraint. No existing table or row is modified, so it cannot fail on data.
-- The composite FK targets opportunities ("id", "companyId"), which already has
-- a unique index (the same target as quote_lines). One transaction: any error
-- rolls everything back.

BEGIN;

-- CreateTable
CREATE TABLE "requirement_checks" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "requirementKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_checks_companyId_idx" ON "requirement_checks"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_checks_opportunityId_requirementKey_key" ON "requirement_checks"("opportunityId", "requirementKey");

-- AddForeignKey
ALTER TABLE "requirement_checks" ADD CONSTRAINT "requirement_checks_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_checks" ADD CONSTRAINT "requirement_checks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_checks" ADD CONSTRAINT "requirement_checks_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Allowed values (the app validates too; the database is the last line).
ALTER TABLE "requirement_checks" ADD CONSTRAINT "requirement_checks_status_check" CHECK ("status" IN ('PENDING', 'DONE', 'NA'));

COMMIT;
