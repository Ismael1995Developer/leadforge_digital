-- LeadForge SaaS - Fase 1
-- Migration aditiva: não remove nem renomeia as tabelas Wa* existentes.

CREATE TYPE "ChannelType" AS ENUM ('WHATSAPP');
CREATE TYPE "ChannelProviderType" AS ENUM ('WHATSAPP_GATEWAY', 'WHATSAPP_CLOUD_API');
CREATE TYPE "ChannelConversationStatus" AS ENUM ('OPEN', 'PENDING', 'CLOSED');
CREATE TYPE "ChannelMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');
CREATE TYPE "ChannelDeliveryStatus" AS ENUM ('UNKNOWN', 'PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED');
CREATE TYPE "ProposalFollowUpStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');

CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
    "aiAutoReplyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "aiMonthlyLimitCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

INSERT INTO "Tenant" (
    "id", "slug", "name", "active", "aiEnabled", "aiAutoReplyEnabled",
    "createdAt", "updatedAt"
)
VALUES (
    'leadforge', 'leadforge', 'LeadForge', true, false, false,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE "TenantMembership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'admin',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TenantMembership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TenantMembership_tenantId_userId_key"
    ON "TenantMembership"("tenantId", "userId");
CREATE INDEX "TenantMembership_userId_active_idx"
    ON "TenantMembership"("userId", "active");
ALTER TABLE "TenantMembership"
    ADD CONSTRAINT "TenantMembership_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TenantMembership"
    ADD CONSTRAINT "TenantMembership_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "TenantMembership" (
    "id", "tenantId", "userId", "role", "active", "createdAt", "updatedAt"
)
SELECT
    'tm_' || substr(md5('leadforge:' || u."id"), 1, 24),
    'leadforge',
    u."id",
    CASE WHEN u."role" = 'admin' THEN 'owner' ELSE 'member' END,
    u."active",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "User" u
ON CONFLICT ("tenantId", "userId") DO NOTHING;

CREATE TABLE "ChannelAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "channel" "ChannelType" NOT NULL,
    "provider" "ChannelProviderType" NOT NULL,
    "externalId" TEXT NOT NULL,
    "displayName" TEXT,
    "phoneNumber" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChannelAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChannelAccount_provider_externalId_key"
    ON "ChannelAccount"("provider", "externalId");
CREATE INDEX "ChannelAccount_tenantId_space_channel_active_idx"
    ON "ChannelAccount"("tenantId", "space", "channel", "active");
ALTER TABLE "ChannelAccount"
    ADD CONSTRAINT "ChannelAccount_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Contact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "channelAccountId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "clientId" TEXT,
    "legacyWaContactId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Contact_legacyWaContactId_key"
    ON "Contact"("legacyWaContactId");
CREATE UNIQUE INDEX "Contact_channelAccountId_externalId_key"
    ON "Contact"("channelAccountId", "externalId");
CREATE INDEX "Contact_tenantId_space_clientId_idx"
    ON "Contact"("tenantId", "space", "clientId");
ALTER TABLE "Contact"
    ADD CONSTRAINT "Contact_channelAccountId_fkey"
    FOREIGN KEY ("channelAccountId") REFERENCES "ChannelAccount"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "channelAccountId" TEXT NOT NULL,
    "contactId" TEXT,
    "externalId" TEXT NOT NULL,
    "subject" TEXT,
    "status" "ChannelConversationStatus" NOT NULL DEFAULT 'OPEN',
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3),
    "legacyWaChatId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Conversation_legacyWaChatId_key"
    ON "Conversation"("legacyWaChatId");
CREATE UNIQUE INDEX "Conversation_channelAccountId_externalId_key"
    ON "Conversation"("channelAccountId", "externalId");
CREATE INDEX "Conversation_tenantId_space_status_lastMessageAt_idx"
    ON "Conversation"("tenantId", "space", "status", "lastMessageAt");
ALTER TABLE "Conversation"
    ADD CONSTRAINT "Conversation_channelAccountId_fkey"
    FOREIGN KEY ("channelAccountId") REFERENCES "ChannelAccount"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Conversation"
    ADD CONSTRAINT "Conversation_contactId_fkey"
    FOREIGN KEY ("contactId") REFERENCES "Contact"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "channelAccountId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "direction" "ChannelMessageDirection" NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "deliveryStatus" "ChannelDeliveryStatus" NOT NULL DEFAULT 'UNKNOWN',
    "payload" JSONB,
    "legacyWaMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Message_legacyWaMessageId_key"
    ON "Message"("legacyWaMessageId");
CREATE UNIQUE INDEX "Message_conversationId_externalId_key"
    ON "Message"("conversationId", "externalId");
CREATE INDEX "Message_tenantId_space_conversationId_sentAt_idx"
    ON "Message"("tenantId", "space", "conversationId", "sentAt");
ALTER TABLE "Message"
    ADD CONSTRAINT "Message_channelAccountId_fkey"
    FOREIGN KEY ("channelAccountId") REFERENCES "ChannelAccount"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Message"
    ADD CONSTRAINT "Message_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WaInboxConversation"
    ADD COLUMN "firstInboundAt" TIMESTAMP(3),
    ADD COLUMN "firstResponseAt" TIMESTAMP(3),
    ADD COLUMN "firstResponseDueAt" TIMESTAMP(3),
    ADD COLUMN "resolutionDueAt" TIMESTAMP(3),
    ADD COLUMN "reopenedCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "lastReopenedAt" TIMESTAMP(3);

ALTER TABLE "WaInboxSettings"
    ADD COLUMN "firstResponseSlaMinutes" INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN "resolutionSlaMinutes" INTEGER NOT NULL DEFAULT 1440;

CREATE INDEX "WaInboxConversation_tenantId_space_firstResponseDueAt_idx"
    ON "WaInboxConversation"("tenantId", "space", "firstResponseDueAt");
CREATE INDEX "WaInboxConversation_tenantId_space_resolutionDueAt_idx"
    ON "WaInboxConversation"("tenantId", "space", "resolutionDueAt");

-- Alguns bancos legados tinham o model no schema.prisma sem a tabela física.
-- Cria a trilha completa quando ausente e só adiciona dealId quando ela existe.
CREATE TABLE IF NOT EXISTS "CommercialFlowEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dealId" TEXT,
    "proposalId" TEXT,
    "contractId" TEXT,
    "invoiceId" TEXT,
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommercialFlowEvent_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "CommercialFlowEvent" ADD COLUMN IF NOT EXISTS "dealId" TEXT;
CREATE INDEX IF NOT EXISTS "CommercialFlowEvent_tenantId_space_createdAt_idx"
    ON "CommercialFlowEvent"("tenantId", "space", "createdAt");
CREATE INDEX IF NOT EXISTS "CommercialFlowEvent_dealId_idx"
    ON "CommercialFlowEvent"("dealId");
CREATE INDEX IF NOT EXISTS "CommercialFlowEvent_proposalId_idx"
    ON "CommercialFlowEvent"("proposalId");
CREATE INDEX IF NOT EXISTS "CommercialFlowEvent_contractId_idx"
    ON "CommercialFlowEvent"("contractId");
CREATE INDEX IF NOT EXISTS "CommercialFlowEvent_invoiceId_idx"
    ON "CommercialFlowEvent"("invoiceId");

CREATE TABLE "ProposalFollowUp" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "dealId" TEXT,
    "taskId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "ProposalFollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProposalFollowUp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProposalFollowUp_taskId_key"
    ON "ProposalFollowUp"("taskId");
CREATE UNIQUE INDEX "ProposalFollowUp_proposalId_sequence_key"
    ON "ProposalFollowUp"("proposalId", "sequence");
CREATE INDEX "ProposalFollowUp_tenantId_space_status_dueAt_idx"
    ON "ProposalFollowUp"("tenantId", "space", "status", "dueAt");
CREATE INDEX "ProposalFollowUp_dealId_status_idx"
    ON "ProposalFollowUp"("dealId", "status");
ALTER TABLE "ProposalFollowUp"
    ADD CONSTRAINT "ProposalFollowUp_proposalId_fkey"
    FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProposalFollowUp"
    ADD CONSTRAINT "ProposalFollowUp_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "Task"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

WITH legacy_tenants AS (
    SELECT DISTINCT "tenantId" FROM "WaChat"
    UNION
    SELECT DISTINCT "tenantId" FROM "WaContact"
    UNION
    SELECT DISTINCT "tenantId" FROM "Proposal"
)
INSERT INTO "Tenant" (
    "id", "slug", "name", "active", "aiEnabled", "aiAutoReplyEnabled",
    "createdAt", "updatedAt"
)
SELECT
    t."tenantId", t."tenantId", t."tenantId", true, false, false,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM legacy_tenants t
WHERE t."tenantId" IS NOT NULL AND t."tenantId" <> ''
ON CONFLICT DO NOTHING;

-- Uma conta genérica por sessão legada do gateway.
WITH legacy_accounts AS (
    SELECT DISTINCT "tenantId", "space" FROM "WaChat"
    UNION
    SELECT DISTINCT "tenantId", "space" FROM "WaContact"
    UNION
    SELECT DISTINCT "tenantId", "space" FROM "WaInboxConversation"
)
INSERT INTO "ChannelAccount" (
    "id", "tenantId", "space", "channel", "provider", "externalId",
    "displayName", "active", "createdAt", "updatedAt"
)
SELECT
    'ca_' || substr(md5(a."tenantId" || ':' || a."space"), 1, 24),
    a."tenantId",
    a."space",
    'WHATSAPP'::"ChannelType",
    'WHATSAPP_GATEWAY'::"ChannelProviderType",
    a."space",
    a."space",
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM legacy_accounts a
ON CONFLICT ("provider", "externalId") DO NOTHING;

INSERT INTO "Contact" (
    "id", "tenantId", "space", "channelAccountId", "externalId",
    "name", "phone", "clientId", "legacyWaContactId", "createdAt", "updatedAt"
)
SELECT
    'ct_' || substr(md5(w."id"), 1, 24),
    w."tenantId",
    w."space",
    a."id",
    w."jid",
    COALESCE(w."name", w."notify"),
    split_part(w."jid", '@', 1),
    w."clientId",
    w."id",
    w."createdAt",
    w."updatedAt"
FROM "WaContact" w
JOIN "ChannelAccount" a
  ON a."tenantId" = w."tenantId"
 AND a."space" = w."space"
 AND a."provider" = 'WHATSAPP_GATEWAY'::"ChannelProviderType"
ON CONFLICT ("channelAccountId", "externalId") DO NOTHING;

INSERT INTO "Conversation" (
    "id", "tenantId", "space", "channelAccountId", "contactId", "externalId",
    "subject", "status", "unreadCount", "lastMessageAt", "legacyWaChatId",
    "createdAt", "updatedAt"
)
SELECT
    'cv_' || substr(md5(w."id"), 1, 24),
    w."tenantId",
    w."space",
    a."id",
    c."id",
    w."jid",
    COALESCE(w."customName", w."name"),
    CASE WHEN i."status" = 'encerrado'
         THEN 'CLOSED'::"ChannelConversationStatus"
         WHEN i."status" = 'pendente'
         THEN 'PENDING'::"ChannelConversationStatus"
         ELSE 'OPEN'::"ChannelConversationStatus"
    END,
    w."unread",
    w."lastMessageAt",
    w."id",
    w."createdAt",
    w."updatedAt"
FROM "WaChat" w
JOIN "ChannelAccount" a
  ON a."tenantId" = w."tenantId"
 AND a."space" = w."space"
 AND a."provider" = 'WHATSAPP_GATEWAY'::"ChannelProviderType"
LEFT JOIN "Contact" c
  ON c."channelAccountId" = a."id" AND c."externalId" = w."jid"
LEFT JOIN "WaInboxConversation" i
  ON i."tenantId" = w."tenantId"
 AND i."space" = w."space"
 AND i."chatJid" = w."jid"
ON CONFLICT ("channelAccountId", "externalId") DO NOTHING;

INSERT INTO "Message" (
    "id", "tenantId", "space", "channelAccountId", "conversationId",
    "externalId", "direction", "sentAt", "text", "type", "deliveryStatus",
    "payload", "legacyWaMessageId", "createdAt", "updatedAt"
)
SELECT
    'msg_' || substr(md5(w."id"), 1, 24),
    w."tenantId",
    w."space",
    c."channelAccountId",
    c."id",
    w."waMessageId",
    CASE WHEN w."fromMe"
         THEN 'OUTBOUND'::"ChannelMessageDirection"
         ELSE 'INBOUND'::"ChannelMessageDirection"
    END,
    w."timestamp",
    w."text",
    w."type",
    CASE
      WHEN COALESCE(w."ackStatus", 0) >= 4 THEN 'READ'::"ChannelDeliveryStatus"
      WHEN COALESCE(w."ackStatus", 0) = 3 THEN 'DELIVERED'::"ChannelDeliveryStatus"
      WHEN COALESCE(w."ackStatus", 0) = 2 THEN 'SENT'::"ChannelDeliveryStatus"
      WHEN COALESCE(w."ackStatus", 0) = 1 THEN 'PENDING'::"ChannelDeliveryStatus"
      ELSE 'UNKNOWN'::"ChannelDeliveryStatus"
    END,
    jsonb_build_object(
      'mimetype', w."mimetype",
      'fileName', w."fileName",
      'quotedId', w."quotedId",
      'deleted', w."deleted"
    ),
    w."id",
    w."createdAt",
    w."updatedAt"
FROM "WaMessage" w
JOIN "Conversation" c
  ON c."tenantId" = w."tenantId"
 AND c."space" = w."space"
 AND c."externalId" = w."chatJid"
ON CONFLICT ("conversationId", "externalId") DO NOTHING;

-- SLA histórico: usa a primeira entrada/saída realmente persistida.
WITH first_inbound AS (
    SELECT
      "tenantId", "space", "chatJid", MIN("timestamp") AS "at"
    FROM "WaMessage"
    WHERE "fromMe" = false
    GROUP BY "tenantId", "space", "chatJid"
),
first_response AS (
    SELECT
      m."tenantId", m."space", m."chatJid", MIN(m."timestamp") AS "at"
    FROM "WaMessage" m
    JOIN first_inbound i
      ON i."tenantId" = m."tenantId"
     AND i."space" = m."space"
     AND i."chatJid" = m."chatJid"
    WHERE m."fromMe" = true AND m."timestamp" >= i."at"
    GROUP BY m."tenantId", m."space", m."chatJid"
)
UPDATE "WaInboxConversation" c
SET
  "firstInboundAt" = i."at",
  "firstResponseAt" = r."at",
  "firstResponseDueAt" = i."at" + make_interval(
    mins => COALESCE(s."firstResponseSlaMinutes", 30)
  ),
  "resolutionDueAt" = i."at" + make_interval(
    mins => COALESCE(s."resolutionSlaMinutes", 1440)
  )
FROM first_inbound i
LEFT JOIN first_response r
  ON r."tenantId" = i."tenantId"
 AND r."space" = i."space"
 AND r."chatJid" = i."chatJid"
LEFT JOIN "WaInboxSettings" s
  ON s."tenantId" = i."tenantId" AND s."space" = i."space"
WHERE c."tenantId" = i."tenantId"
  AND c."space" = i."space"
  AND c."chatJid" = i."chatJid";
