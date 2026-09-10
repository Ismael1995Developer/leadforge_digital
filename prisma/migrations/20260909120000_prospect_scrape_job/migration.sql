-- CreateEnum
CREATE TYPE "ProspectScrapeJobStatus" AS ENUM ('AGENDADO', 'PROCESSANDO', 'CONCLUIDO', 'FALHA', 'CANCELADO');

-- AlterEnum
ALTER TYPE "ProspectSource" ADD VALUE 'GOOGLE_MAPS_SCRAPER';

-- AlterTable
ALTER TABLE "ProspectCompany" ADD COLUMN     "emails" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "prospectScrapeEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "prospectScrapeMonthlyCompanyLimit" INTEGER,
ADD COLUMN     "prospectScrapeMonthlyJobLimit" INTEGER;

-- CreateTable
CREATE TABLE "ProspectScrapeJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "status" "ProspectScrapeJobStatus" NOT NULL DEFAULT 'AGENDADO',
    "maxResults" INTEGER NOT NULL,
    "skipEmails" BOOLEAN NOT NULL DEFAULT false,
    "timeoutSeconds" INTEGER NOT NULL DEFAULT 900,
    "claimedAt" TIMESTAMP(3),
    "claimedBy" TEXT,
    "cancelRequestedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "lastErrorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProspectScrapeJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectScrapeJobEvent" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProspectScrapeJobEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProspectScrapeJob_tenantId_space_status_idx" ON "ProspectScrapeJob"("tenantId", "space", "status");

-- CreateIndex
CREATE INDEX "ProspectScrapeJob_status_createdAt_idx" ON "ProspectScrapeJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ProspectScrapeJob_searchId_idx" ON "ProspectScrapeJob"("searchId");

-- CreateIndex
CREATE INDEX "ProspectScrapeJobEvent_jobId_createdAt_idx" ON "ProspectScrapeJobEvent"("jobId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProspectScrapeJob" ADD CONSTRAINT "ProspectScrapeJob_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "ProspectSearch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProspectScrapeJobEvent" ADD CONSTRAINT "ProspectScrapeJobEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ProspectScrapeJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

