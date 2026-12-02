-- Additive: marketing landing leads (newsletter + contact). No relation to the
-- authenticated app. Upserted on (kind, email).
CREATE TYPE "LeadKind" AS ENUM ('NICHOS_NEWSLETTER', 'CONTACT');

CREATE TABLE "landing_leads" (
    "id" TEXT NOT NULL,
    "kind" "LeadKind" NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "organization" TEXT,
    "rubro" TEXT,
    "message" TEXT,
    "interestPlan" TEXT,
    "consent" BOOLEAN NOT NULL DEFAULT false,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "referrer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "landing_leads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "landing_leads_kind_email_key" ON "landing_leads"("kind", "email");
