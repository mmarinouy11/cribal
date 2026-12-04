-- M2c: foreign keys for the tenant tables market_analyses, proposals,
-- pliego_chats and proposal_chats (companyId had no FK). Runs at container
-- start, so it must not be able to fail on data: inconsistent rows are removed
-- first (production audit `npm run audit:tenant-fks` reported 0), and the whole
-- migration is one transaction — any error rolls everything back.

BEGIN;

-- ---------------------------------------------------------------------------
-- Defensive cleanup (expected to delete 0 rows). A row is consistent only when
-- its (opportunityId, companyId) matches its opportunity's own company; since
-- opportunities.companyId is itself an FK to company_configs, that also rules
-- out rows whose company no longer exists. Messages go before their chats.
-- ---------------------------------------------------------------------------

DELETE FROM "chat_messages" m
WHERE m."chatId" IN (
  SELECT t."id" FROM "pliego_chats" t
  WHERE NOT EXISTS (
    SELECT 1 FROM "opportunities" o
    WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
  )
);

DELETE FROM "proposal_chat_messages" m
WHERE m."chatId" IN (
  SELECT t."id" FROM "proposal_chats" t
  WHERE NOT EXISTS (
    SELECT 1 FROM "opportunities" o
    WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
  )
);

DELETE FROM "pliego_chats" t
WHERE NOT EXISTS (
  SELECT 1 FROM "opportunities" o
  WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
);

DELETE FROM "proposal_chats" t
WHERE NOT EXISTS (
  SELECT 1 FROM "opportunities" o
  WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
);

DELETE FROM "proposals" t
WHERE NOT EXISTS (
  SELECT 1 FROM "opportunities" o
  WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
);

DELETE FROM "market_analyses" t
WHERE NOT EXISTS (
  SELECT 1 FROM "opportunities" o
  WHERE o."id" = t."opportunityId" AND o."companyId" = t."companyId"
);

-- ---------------------------------------------------------------------------
-- Constraints. The plain opportunityId FKs are replaced by composite
-- (opportunityId, companyId) FKs with the same actions (they imply them); the
-- new companyId FKs cascade from the company; chat messages cascade from their
-- chat so that cascade is not blocked.
-- ---------------------------------------------------------------------------

-- DropForeignKey
ALTER TABLE "market_analyses" DROP CONSTRAINT "market_analyses_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "proposals" DROP CONSTRAINT "proposals_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "pliego_chats" DROP CONSTRAINT "pliego_chats_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_chatId_fkey";

-- DropForeignKey
ALTER TABLE "proposal_chats" DROP CONSTRAINT "proposal_chats_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "proposal_chat_messages" DROP CONSTRAINT "proposal_chat_messages_chatId_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "opportunities_id_companyId_key" ON "opportunities"("id", "companyId");

-- CreateIndex
CREATE INDEX "market_analyses_companyId_idx" ON "market_analyses"("companyId");

-- CreateIndex
CREATE INDEX "proposals_companyId_idx" ON "proposals"("companyId");

-- CreateIndex
CREATE INDEX "pliego_chats_companyId_idx" ON "pliego_chats"("companyId");

-- CreateIndex
CREATE INDEX "proposal_chats_companyId_idx" ON "proposal_chats"("companyId");

-- AddForeignKey
ALTER TABLE "market_analyses" ADD CONSTRAINT "market_analyses_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_analyses" ADD CONSTRAINT "market_analyses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pliego_chats" ADD CONSTRAINT "pliego_chats_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pliego_chats" ADD CONSTRAINT "pliego_chats_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "pliego_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_chats" ADD CONSTRAINT "proposal_chats_opportunityId_companyId_fkey" FOREIGN KEY ("opportunityId", "companyId") REFERENCES "opportunities"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_chats" ADD CONSTRAINT "proposal_chats_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_chat_messages" ADD CONSTRAINT "proposal_chat_messages_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "proposal_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
