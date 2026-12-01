-- Opportunity status model v2.
--
-- Postgres cannot drop enum values, so we create a new enum, migrate the column
-- with an explicit CASE, then swap the types. All statements run inside Prisma's
-- migration transaction.
--
-- Status mapping:
--   NUEVA       -> NUEVA
--   REVISANDO   -> PROCESANDO
--   RELEVANTE   -> PROCESANDO
--   CONTACTADA  -> PENDIENTE_RESPUESTA
--   OFERTADA    -> OFERTADA
--   DESCARTADA  -> DESESTIMADA
--   NO_FIT      -> DESESTIMADA
--   ARCHIVADA   -> CERRADA
--
-- dismissReason / dismissComment / dismissedAt are untouched.

-- New status enum.
CREATE TYPE "OpportunityStatus_new" AS ENUM (
  'NUEVA',
  'PROCESANDO',
  'PENDIENTE_RESPUESTA',
  'OFERTADA',
  'DESESTIMADA',
  'CERRADA'
);

-- Drop the default so the column can change type.
ALTER TABLE "opportunities" ALTER COLUMN "status" DROP DEFAULT;

-- Migrate the column with the explicit mapping above.
ALTER TABLE "opportunities"
  ALTER COLUMN "status" TYPE "OpportunityStatus_new"
  USING (
    CASE "status"::text
      WHEN 'NUEVA' THEN 'NUEVA'
      WHEN 'REVISANDO' THEN 'PROCESANDO'
      WHEN 'RELEVANTE' THEN 'PROCESANDO'
      WHEN 'CONTACTADA' THEN 'PENDIENTE_RESPUESTA'
      WHEN 'OFERTADA' THEN 'OFERTADA'
      WHEN 'DESCARTADA' THEN 'DESESTIMADA'
      WHEN 'NO_FIT' THEN 'DESESTIMADA'
      WHEN 'ARCHIVADA' THEN 'CERRADA'
      ELSE 'NUEVA'
    END
  )::"OpportunityStatus_new";

-- Restore the default and swap the enum types.
ALTER TABLE "opportunities" ALTER COLUMN "status" SET DEFAULT 'NUEVA';
DROP TYPE "OpportunityStatus";
ALTER TYPE "OpportunityStatus_new" RENAME TO "OpportunityStatus";

-- New outcome enum + nullable column (only meaningful when status = CERRADA).
CREATE TYPE "OpportunityOutcome" AS ENUM ('GANADA', 'PERDIDA', 'DESIERTA');
ALTER TABLE "opportunities" ADD COLUMN "outcome" "OpportunityOutcome";
