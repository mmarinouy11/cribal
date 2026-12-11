-- MAIL1: one row per e-mail sent to a recipient, of a kind, on a Montevideo
-- day ("YYYY-MM-DD"). The unique key is the idempotency guard: the morning
-- "Cierran hoy" e-mail and the daily digest are never sent twice to the same
-- recipient on the same day (restarts, redeploys, manual runs). The sender
-- claims the row before sending and removes it if the send fails.
-- Additive only: one new, empty table with its unique index. No existing table
-- or row is modified, so it cannot fail on data. One transaction.

BEGIN;

-- CreateTable
CREATE TABLE "email_sends" (
    "id" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_sends_recipient_kind_day_key" ON "email_sends"("recipient", "kind", "day");

-- CreateIndex
CREATE INDEX "email_sends_day_idx" ON "email_sends"("day");

COMMIT;
