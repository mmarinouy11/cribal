-- MKT3a: follow-up of a call after its closing — who submitted offers (opening
-- record) and who won each item (adjudication), plus who set an opportunity's
-- outcome (AUTO / MANUAL) and what set its status when it was not the user.
-- Additive only: two new, empty global tables (no companyId) with their indexes
-- and foreign keys, and new NULLABLE columns without defaults on
-- global_tenders and opportunities (existing rows get NULL; nothing is
-- rewritten). The CHECK constraints accept NULL, so every existing row passes
-- them: it cannot fail on data. Both foreign keys target
-- global_tenders."tenderId", the PRIMARY KEY of global_tenders
-- ("global_tenders_pkey"), so the referenced column already has a unique index
-- (the same target as tender_conditions in 35). One transaction: any error
-- rolls everything back.

BEGIN;

-- AlterTable
ALTER TABLE "global_tenders" ADD COLUMN "awardStatus" TEXT,
ADD COLUMN "awardCheckedAt" TIMESTAMP(3),
ADD COLUMN "followUpUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "opportunities" ADD COLUMN "outcomeSource" TEXT,
ADD COLUMN "statusSource" TEXT;

-- CreateTable
CREATE TABLE "tender_offerers" (
    "id" TEXT NOT NULL,
    "globalTenderId" TEXT NOT NULL,
    "rut" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'ACTA_APERTURA',
    "openedAt" TIMESTAMP(3),
    "documentName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tender_offerers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_award_lines" (
    "id" TEXT NOT NULL,
    "globalTenderId" TEXT NOT NULL,
    "itemNumber" INTEGER NOT NULL,
    "articleCode" TEXT,
    "supplierName" TEXT NOT NULL,
    "supplierRut" TEXT,
    "unitPriceNoTax" DECIMAL(14,4),
    "currency" TEXT,
    "quantity" TEXT,
    "variation" TEXT,
    "resolution" TEXT,
    "awardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tender_award_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tender_offerers_globalTenderId_rut_key" ON "tender_offerers"("globalTenderId", "rut");

-- CreateIndex
CREATE INDEX "tender_offerers_rut_idx" ON "tender_offerers"("rut");

-- CreateIndex
CREATE UNIQUE INDEX "tender_award_lines_globalTenderId_itemNumber_supplierName_key" ON "tender_award_lines"("globalTenderId", "itemNumber", "supplierName");

-- CreateIndex
CREATE INDEX "tender_award_lines_supplierRut_idx" ON "tender_award_lines"("supplierRut");

-- AddForeignKey
ALTER TABLE "tender_offerers" ADD CONSTRAINT "tender_offerers_globalTenderId_fkey" FOREIGN KEY ("globalTenderId") REFERENCES "global_tenders"("tenderId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_award_lines" ADD CONSTRAINT "tender_award_lines_globalTenderId_fkey" FOREIGN KEY ("globalTenderId") REFERENCES "global_tenders"("tenderId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values (the app validates too; the database is the last line). NULL passes.
ALTER TABLE "global_tenders" ADD CONSTRAINT "global_tenders_awardStatus_check" CHECK ("awardStatus" IN ('ADJUDICADA_TOTAL', 'ADJUDICADA_PARCIAL', 'DESIERTA', 'SIN_EFECTO', 'ANULADA', 'OFERTAS_RECHAZADAS'));

ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_outcomeSource_check" CHECK ("outcomeSource" IN ('AUTO', 'MANUAL'));

ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_statusSource_check" CHECK ("statusSource" IN ('ACTA_APERTURA'));

ALTER TABLE "tender_offerers" ADD CONSTRAINT "tender_offerers_source_check" CHECK ("source" IN ('ACTA_APERTURA'));

COMMIT;
