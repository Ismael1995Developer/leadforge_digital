-- CreateEnum
CREATE TYPE "UserAccessKind" AS ENUM ('LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGOUT', 'SESSION_REVOKED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionsValidFrom" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "UserPresenceSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "space" TEXT,
    "client" TEXT,
    "ip" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "endedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "UserPresenceSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserAccessEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT,
    "emailAttempted" TEXT,
    "kind" "UserAccessKind" NOT NULL,
    "ip" TEXT,
    "client" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserAccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserActivityEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT,
    "userId" TEXT,
    "actorName" TEXT,
    "type" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "entity" TEXT,
    "entityId" TEXT,
    "result" TEXT NOT NULL DEFAULT 'OK',
    "durationMs" INTEGER,
    "changes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserActivityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserActiveDaily" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "space" TEXT NOT NULL DEFAULT '-',
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserActiveDaily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserPresenceSession_tenantId_lastSeenAt_idx" ON "UserPresenceSession"("tenantId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "UserPresenceSession_userId_lastSeenAt_idx" ON "UserPresenceSession"("userId", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserPresenceSession_tenantId_userId_deviceId_key" ON "UserPresenceSession"("tenantId", "userId", "deviceId");

-- CreateIndex
CREATE INDEX "UserAccessEvent_tenantId_createdAt_idx" ON "UserAccessEvent"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "UserAccessEvent_userId_createdAt_idx" ON "UserAccessEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UserAccessEvent_tenantId_kind_createdAt_idx" ON "UserAccessEvent"("tenantId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "UserActivityEvent_tenantId_createdAt_idx" ON "UserActivityEvent"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "UserActivityEvent_tenantId_type_createdAt_idx" ON "UserActivityEvent"("tenantId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "UserActivityEvent_tenantId_module_createdAt_idx" ON "UserActivityEvent"("tenantId", "module", "createdAt");

-- CreateIndex
CREATE INDEX "UserActivityEvent_userId_createdAt_idx" ON "UserActivityEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UserActiveDaily_tenantId_day_idx" ON "UserActiveDaily"("tenantId", "day");

-- CreateIndex
CREATE INDEX "UserActiveDaily_userId_day_idx" ON "UserActiveDaily"("userId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "UserActiveDaily_tenantId_userId_day_space_key" ON "UserActiveDaily"("tenantId", "userId", "day", "space");

-- AddForeignKey
ALTER TABLE "UserPresenceSession" ADD CONSTRAINT "UserPresenceSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAccessEvent" ADD CONSTRAINT "UserAccessEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

