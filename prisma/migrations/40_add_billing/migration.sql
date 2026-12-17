-- PAG1: card subscriptions with Mercado Pago (preapproval without a plan).
-- Additive only: three new, empty tables (billing_subscriptions,
-- billing_payments, billing_webhook_events) with their indexes and foreign
-- keys, and ONE new nullable column on subscriptions ("activationSource":
-- MANUAL | MERCADOPAGO; null = activated before PAG1, treated as manual).
-- No existing column, enum or row is modified, so it cannot fail on data.
-- The new tables reuse the existing "PlanCode" and "BillingCycle" enums
-- without changing them. billing_payments targets the new
-- billing_subscriptions("id", "companyId") unique index created just before
-- it. One transaction: any error rolls everything back.

BEGIN;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "activationSource" TEXT;

-- CreateTable
CREATE TABLE "billing_subscriptions" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'mercadopago',
    "providerSubscriptionId" TEXT,
    "plan" "PlanCode" NOT NULL,
    "period" "BillingCycle" NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "clients" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payerEmail" TEXT NOT NULL,
    "initPoint" TEXT,
    "startDate" TIMESTAMP(3),
    "nextChargeAt" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "canceledAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "replacesId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_payments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "invoiceStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "invoiceRef" TEXT,
    "invoicedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_webhook_events" (
    "id" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "payload" JSONB NOT NULL,
    "error" TEXT,

    CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_subscriptions_providerSubscriptionId_key" ON "billing_subscriptions"("providerSubscriptionId");

-- CreateIndex
CREATE INDEX "billing_subscriptions_companyId_idx" ON "billing_subscriptions"("companyId");

-- CreateIndex
CREATE INDEX "billing_subscriptions_organizationId_idx" ON "billing_subscriptions"("organizationId");

-- CreateIndex
CREATE INDEX "billing_subscriptions_status_idx" ON "billing_subscriptions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "billing_subscriptions_id_companyId_key" ON "billing_subscriptions"("id", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payments_providerPaymentId_key" ON "billing_payments"("providerPaymentId");

-- CreateIndex
CREATE INDEX "billing_payments_companyId_idx" ON "billing_payments"("companyId");

-- CreateIndex
CREATE INDEX "billing_payments_subscriptionId_idx" ON "billing_payments"("subscriptionId");

-- CreateIndex
CREATE INDEX "billing_payments_invoiceStatus_idx" ON "billing_payments"("invoiceStatus");

-- CreateIndex
CREATE UNIQUE INDEX "billing_webhook_events_providerEventId_key" ON "billing_webhook_events"("providerEventId");

-- CreateIndex
CREATE INDEX "billing_webhook_events_processedAt_idx" ON "billing_webhook_events"("processedAt");

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_subscriptionId_companyId_fkey" FOREIGN KEY ("subscriptionId", "companyId") REFERENCES "billing_subscriptions"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
