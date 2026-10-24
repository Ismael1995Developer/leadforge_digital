-- CreateEnum
CREATE TYPE "LogLevel" AS ENUM ('INFO', 'WARN', 'ERROR', 'CRITICAL');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isMasterAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TechnicalLogEvent" (
    "id" TEXT NOT NULL,
    "level" "LogLevel" NOT NULL,
    "scope" TEXT NOT NULL,
    "action" TEXT,
    "message" TEXT NOT NULL,
    "errorName" TEXT,
    "sanitizedStack" TEXT,
    "requestId" TEXT,
    "path" TEXT,
    "method" TEXT,
    "statusCode" INTEGER,
    "tenantId" TEXT,
    "space" TEXT,
    "userId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalLogEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TechnicalLogEvent_createdAt_idx" ON "TechnicalLogEvent"("createdAt");

-- CreateIndex
CREATE INDEX "TechnicalLogEvent_level_createdAt_idx" ON "TechnicalLogEvent"("level", "createdAt");

-- CreateIndex
CREATE INDEX "TechnicalLogEvent_scope_createdAt_idx" ON "TechnicalLogEvent"("scope", "createdAt");

-- CreateIndex
CREATE INDEX "TechnicalLogEvent_requestId_idx" ON "TechnicalLogEvent"("requestId");

