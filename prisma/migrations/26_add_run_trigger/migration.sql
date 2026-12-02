-- Additive: record what started each run. Nullable with no default, so existing
-- rows stay NULL (deriveRunType falls back to its time-based heuristic for them)
-- and history is never mislabelled.
CREATE TYPE "RunTrigger" AS ENUM ('SCHEDULED', 'MANUAL', 'ONBOARDING');

ALTER TABLE "runs" ADD COLUMN "trigger" "RunTrigger";
