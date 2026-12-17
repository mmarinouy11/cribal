-- PAG1.2: prices in USD, charged in UYU at the BCU rate updated before each
-- charge. Additive only: one new, empty table (fx_rates: one BCU rate per day
-- and series) and nullable columns on the PAG1 billing tables
-- (billing_subscriptions: amountUsd, lastFxRate, lastFxDate,
-- lastAmountUpdateAt; billing_payments: amountUsd, fxRate, fxDate). No existing
-- column, enum or row is modified. One transaction: any error rolls everything back.

BEGIN;

-- AlterTable
ALTER TABLE "billing_payments" ADD COLUMN     "amountUsd" DECIMAL(12,2),
ADD COLUMN     "fxDate" DATE,
ADD COLUMN     "fxRate" DECIMAL(12,4);

-- AlterTable
ALTER TABLE "billing_subscriptions" ADD COLUMN     "amountUsd" DECIMAL(12,2),
ADD COLUMN     "lastAmountUpdateAt" TIMESTAMP(3),
ADD COLUMN     "lastFxDate" DATE,
ADD COLUMN     "lastFxRate" DECIMAL(12,4);

-- CreateTable
CREATE TABLE "fx_rates" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "series" TEXT NOT NULL,
    "rate" DECIMAL(12,4) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'BCU',
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fx_rates_series_date_idx" ON "fx_rates"("series", "date");

-- CreateIndex
CREATE UNIQUE INDEX "fx_rates_date_series_key" ON "fx_rates"("date", "series");


COMMIT;
