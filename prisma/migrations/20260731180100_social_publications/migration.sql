-- CreateEnum
CREATE TYPE "SocialPublicationChannel" AS ENUM ('FACEBOOK', 'INSTAGRAM');

-- CreateEnum
CREATE TYPE "SocialPublicationJobStatus" AS ENUM ('AGENDADO', 'PROCESSANDO', 'PUBLICADO', 'FALHA');

-- CreateEnum
CREATE TYPE "SocialPublicationEventType" AS ENUM ('DISPATCH_ATTEMPT', 'CLAIMED', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "AutomationDispatchMode" AS ENUM ('AGENDADO', 'WEBHOOK', 'HIBRIDO');

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "mode" "AutomationDispatchMode" NOT NULL DEFAULT 'AGENDADO';

-- AlterTable
ALTER TABLE "ContentPost" ADD COLUMN     "channels" "SocialPublicationChannel"[] DEFAULT ARRAY[]::"SocialPublicationChannel"[],
ADD COLUMN     "scheduledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SocialPublicationJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "postId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "channel" "SocialPublicationChannel" NOT NULL,
    "status" "SocialPublicationJobStatus" NOT NULL DEFAULT 'AGENDADO',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "claimedAt" TIMESTAMP(3),
    "claimedBy" TEXT,
    "externalId" TEXT,
    "containerId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "lastErrorMessage" TEXT,
    "lastHttpStatus" INTEGER,
    "lastRetryable" BOOLEAN,
    "requestedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialPublicationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPublicationJobEvent" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "type" "SocialPublicationEventType" NOT NULL,
    "automationId" TEXT,
    "httpStatus" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "externalId" TEXT,
    "requestedById" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPublicationJobEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SocialPublicationJob_idempotencyKey_key" ON "SocialPublicationJob"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SocialPublicationJob_tenantId_space_status_scheduledAt_idx" ON "SocialPublicationJob"("tenantId", "space", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "SocialPublicationJob_clientId_status_idx" ON "SocialPublicationJob"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPublicationJob_postId_channel_key" ON "SocialPublicationJob"("postId", "channel");

-- CreateIndex
CREATE INDEX "SocialPublicationJobEvent_jobId_createdAt_idx" ON "SocialPublicationJobEvent"("jobId", "createdAt");

-- AddForeignKey
ALTER TABLE "SocialPublicationJob" ADD CONSTRAINT "SocialPublicationJob_postId_fkey" FOREIGN KEY ("postId") REFERENCES "ContentPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPublicationJobEvent" ADD CONSTRAINT "SocialPublicationJobEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "SocialPublicationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

