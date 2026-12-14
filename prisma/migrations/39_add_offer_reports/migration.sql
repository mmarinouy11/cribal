-- MKT3b: the "Reporte de comparación de ofertas" a company exports from SICE
-- (with its own login) and uploads to Cribal: every offer per item of one of
-- its calls. Company data, PRIVATE to the company that uploads it (companyId
-- on both tables, never global, never part of another company's market).
-- Only the parsed offers are stored, never the file.
-- Additive only: two new, empty tables with their indexes, foreign keys and
-- CHECK constraints. No existing table or row is modified, so it cannot fail
-- on data. The composite foreign key targets opportunities("id", "companyId"),
-- which already has its unique index (the same target as quote_lines in 34
-- and requirement_checks in 36); offer_report_lines targets the new
-- offer_reports("id", "companyId") unique index created just before it.
-- One transaction: any error rolls everything back.

BEGIN;

-- CreateTable
CREATE TABLE "offer_reports" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "uploadedById" TEXT,
    "ownSupplierName" TEXT,
    "itemsCount" INTEGER NOT NULL,
    "offersCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offer_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_report_lines" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "itemNumber" INTEGER NOT NULL,
    "articleCode" TEXT,
    "itemTitle" TEXT,
    "supplierName" TEXT NOT NULL,
    "variation" TEXT,
    "unitPriceNoTax" DECIMAL(14,4),
    "currency" TEXT,
    "quantity" TEXT,
    "tax" TEXT,
    "totalWithTax" DECIMAL(16,4),
    "observation" TEXT,
    "preference" TEXT,
    "submittedAt" TIMESTAMP(3),
    "rankInItem" INTEGER,
    "isOwn" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "offer_report_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offer_reports_companyId_idx" ON "offer_reports"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "offer_reports_opportunityId_key" ON "offer_reports"("opportunityId");

-- CreateIndex
CREATE UNIQUE INDEX "offer_reports_id_companyId_key" ON "offer_reports"("id", "companyId");

-- CreateIndex
CREATE INDEX "offer_report_lines_reportId_idx" ON "offer_report_lines"("reportId");

-- CreateIndex
CREATE INDEX "offer_report_lines_companyId_idx" ON "offer_report_lines"("companyId");

-- AddForeignKey
ALTER TABLE "offer_reports" ADD CONSTRAINT "offer_reports_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_reports" ADD CONSTRAINT "offer_reports_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_reports" ADD CONSTRAINT "offer_reports_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_report_lines" ADD CONSTRAINT "offer_report_lines_reportId_companyId_fkey" FOREIGN KEY ("reportId", "companyId") REFERENCES "offer_reports"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_report_lines" ADD CONSTRAINT "offer_report_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Allowed values (the app validates too; the database is the last line).
ALTER TABLE "offer_reports" ADD CONSTRAINT "offer_reports_counts_check" CHECK ("itemsCount" >= 0 AND "offersCount" >= 0);
ALTER TABLE "offer_report_lines" ADD CONSTRAINT "offer_report_lines_itemNumber_check" CHECK ("itemNumber" > 0);
ALTER TABLE "offer_report_lines" ADD CONSTRAINT "offer_report_lines_rankInItem_check" CHECK ("rankInItem" IS NULL OR "rankInItem" > 0);

COMMIT;
