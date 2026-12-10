-- MKT2: "Mi cotización" — the company's own price per tender item.
-- Additive only: one new, empty table with its indexes, foreign keys and CHECK
-- constraints. No existing table or row is modified, so it cannot fail on
-- data. One transaction: any error rolls everything back.

BEGIN;

-- CreateTable
CREATE TABLE "quote_lines" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "itemNumber" INTEGER NOT NULL,
    "articleCode" TEXT,
    "unitPrice" DECIMAL(14,4),
    "currency" TEXT NOT NULL DEFAULT 'UYU',
    "ivaRate" DECIMAL(5,2) NOT NULL DEFAULT 22,
    "brand" TEXT,
    "model" TEXT,
    "note" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_lines_companyId_idx" ON "quote_lines"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "quote_lines_opportunityId_itemNumber_key" ON "quote_lines"("opportunityId", "itemNumber");

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Allowed values (the app validates too; the database is the last line).
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_currency_check" CHECK ("currency" IN ('UYU', 'USD'));
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_ivaRate_check" CHECK ("ivaRate" IN (22, 10, 0));
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_unitPrice_check" CHECK ("unitPrice" IS NULL OR "unitPrice" > 0);

COMMIT;
