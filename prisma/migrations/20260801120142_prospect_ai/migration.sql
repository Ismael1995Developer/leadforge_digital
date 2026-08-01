-- CreateEnum
CREATE TYPE "ProspectSource" AS ENUM ('GOOGLE_PLACES', 'CSV_IMPORT', 'MANUAL');

-- CreateEnum
CREATE TYPE "ProspectStatus" AS ENUM ('COLETADA', 'ENRIQUECENDO', 'ENRIQUECIDA', 'ANALISADA', 'CONVERTIDA', 'DESCARTADA', 'ERRO');

-- CreateEnum
CREATE TYPE "ProspectAnalysisMode" AS ENUM ('MANUAL_RULES', 'AI');

-- CreateTable
CREATE TABLE "ProspectSearch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "keyword" TEXT,
    "segment" TEXT,
    "city" TEXT,
    "state" TEXT,
    "zipCode" TEXT,
    "radiusKm" INTEGER,
    "category" TEXT,
    "minRating" DECIMAL(2,1),
    "minReviewCount" INTEGER,
    "source" "ProspectSource" NOT NULL DEFAULT 'GOOGLE_PLACES',
    "lastRunAt" TIMESTAMP(3),
    "lastRunCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ProspectSearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectCompany" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "searchId" TEXT,
    "source" "ProspectSource" NOT NULL,
    "externalId" TEXT,
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "tradeName" TEXT,
    "cnpj" TEXT,
    "category" TEXT,
    "segment" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "zipCode" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "phone" TEXT,
    "whatsapp" TEXT,
    "email" TEXT,
    "website" TEXT,
    "domain" TEXT,
    "instagram" TEXT,
    "facebook" TEXT,
    "linkedin" TEXT,
    "rating" DECIMAL(2,1),
    "reviewCount" INTEGER,
    "openingHours" JSONB,
    "status" "ProspectStatus" NOT NULL DEFAULT 'COLETADA',
    "score" INTEGER,
    "convertedClientId" TEXT,
    "convertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ProspectCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectEnrichment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "auditedUrl" TEXT,
    "reachable" BOOLEAN NOT NULL DEFAULT false,
    "responseMs" INTEGER,
    "hasSsl" BOOLEAN NOT NULL DEFAULT false,
    "hasViewport" BOOLEAN NOT NULL DEFAULT false,
    "hasTitle" BOOLEAN NOT NULL DEFAULT false,
    "hasDescription" BOOLEAN NOT NULL DEFAULT false,
    "hasOpenGraph" BOOLEAN NOT NULL DEFAULT false,
    "hasSitemap" BOOLEAN NOT NULL DEFAULT false,
    "hasRobots" BOOLEAN NOT NULL DEFAULT false,
    "hasAnalytics" BOOLEAN NOT NULL DEFAULT false,
    "hasTagManager" BOOLEAN NOT NULL DEFAULT false,
    "hasMetaPixel" BOOLEAN NOT NULL DEFAULT false,
    "hasContactForm" BOOLEAN NOT NULL DEFAULT false,
    "hasWhatsappLink" BOOLEAN NOT NULL DEFAULT false,
    "hasChat" BOOLEAN NOT NULL DEFAULT false,
    "siteScore" INTEGER,
    "checks" JSONB,
    "technologies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProspectEnrichment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectScoreRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "label" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "operator" TEXT NOT NULL,
    "value" TEXT,
    "points" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ProspectScoreRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectAnalysis" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "mode" "ProspectAnalysisMode" NOT NULL,
    "score" INTEGER NOT NULL,
    "breakdown" JSONB,
    "summary" TEXT,
    "strengths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "weaknesses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "opportunities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "risks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recommendations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conversionProbability" INTEGER,
    "priority" TEXT,
    "nextSteps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aiProvider" TEXT,
    "aiModel" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProspectAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT,
    "payload" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProspectEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProspectSearch_tenantId_space_deletedAt_idx" ON "ProspectSearch"("tenantId", "space", "deletedAt");

-- CreateIndex
CREATE INDEX "ProspectCompany_tenantId_space_status_idx" ON "ProspectCompany"("tenantId", "space", "status");

-- CreateIndex
CREATE INDEX "ProspectCompany_tenantId_space_score_idx" ON "ProspectCompany"("tenantId", "space", "score");

-- CreateIndex
CREATE INDEX "ProspectCompany_tenantId_domain_idx" ON "ProspectCompany"("tenantId", "domain");

-- CreateIndex
CREATE INDEX "ProspectCompany_tenantId_cnpj_idx" ON "ProspectCompany"("tenantId", "cnpj");

-- CreateIndex
CREATE INDEX "ProspectCompany_searchId_idx" ON "ProspectCompany"("searchId");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectCompany_tenantId_source_externalId_key" ON "ProspectCompany"("tenantId", "source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectEnrichment_companyId_key" ON "ProspectEnrichment"("companyId");

-- CreateIndex
CREATE INDEX "ProspectScoreRule_tenantId_space_active_position_idx" ON "ProspectScoreRule"("tenantId", "space", "active", "position");

-- CreateIndex
CREATE INDEX "ProspectAnalysis_companyId_createdAt_idx" ON "ProspectAnalysis"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "ProspectEvent_companyId_createdAt_idx" ON "ProspectEvent"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProspectCompany" ADD CONSTRAINT "ProspectCompany_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "ProspectSearch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProspectEnrichment" ADD CONSTRAINT "ProspectEnrichment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "ProspectCompany"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProspectAnalysis" ADD CONSTRAINT "ProspectAnalysis_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "ProspectCompany"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProspectEvent" ADD CONSTRAINT "ProspectEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "ProspectCompany"("id") ON DELETE CASCADE ON UPDATE CASCADE;
