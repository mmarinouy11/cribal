-- CreateEnum
CREATE TYPE "OrgKind" AS ENUM ('SOCIO', 'EMPRESA', 'RED');

-- CreateEnum
CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "MemberScope" AS ENUM ('ALL', 'ASSIGNED');

-- CreateEnum
CREATE TYPE "CompanyRole" AS ENUM ('VIEWER');

-- AlterTable
ALTER TABLE "company_configs" ADD COLUMN     "organizationId" TEXT;

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "OrgKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" "OrgRole" NOT NULL,
    "scope" "MemberScope" NOT NULL DEFAULT 'ALL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("userId","organizationId")
);

-- CreateTable
CREATE TABLE "member_companies" (
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_companies_pkey" PRIMARY KEY ("userId","organizationId","companyId")
);

-- CreateTable
CREATE TABLE "company_accesses" (
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" "CompanyRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_accesses_pkey" PRIMARY KEY ("userId","companyId")
);

-- CreateIndex
CREATE INDEX "memberships_organizationId_idx" ON "memberships"("organizationId");

-- CreateIndex
CREATE INDEX "member_companies_companyId_idx" ON "member_companies"("companyId");

-- CreateIndex
CREATE INDEX "company_accesses_companyId_idx" ON "company_accesses"("companyId");

-- CreateIndex
CREATE INDEX "company_configs_organizationId_idx" ON "company_configs"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "company_configs_id_organizationId_key" ON "company_configs"("id", "organizationId");

-- AddForeignKey
ALTER TABLE "company_configs" ADD CONSTRAINT "company_configs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_companies" ADD CONSTRAINT "member_companies_userId_organizationId_fkey" FOREIGN KEY ("userId", "organizationId") REFERENCES "memberships"("userId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_companies" ADD CONSTRAINT "member_companies_companyId_organizationId_fkey" FOREIGN KEY ("companyId", "organizationId") REFERENCES "company_configs"("id", "organizationId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "company_accesses" ADD CONSTRAINT "company_accesses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_accesses" ADD CONSTRAINT "company_accesses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

