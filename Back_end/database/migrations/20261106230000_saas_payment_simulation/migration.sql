-- Feature-015.3 — simulação financeira segura. Somente aditiva.
--
-- Cria SaasPaymentAttempt, SaasWebhookEvent e SaasReconciliationItem e o
-- motivo de suspensão da assinatura. Substitui (CREATE OR REPLACE) a guarda de
-- UPDATE da assinatura para que só a suspensão por inadimplência encerre
-- sozinha. Nada aqui chama provedor real nem toca Invoice, Payment ou Tenant.
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).
--
-- A coluna suspensionReason acompanha um CHECK que exige motivo em toda
-- assinatura suspensa: a migration falha alto se já existir alguma. As tabelas
-- da 015.1 e da 015.2 ainda estão vazias em todos os bancos.
--
-- O trecho de CREATE TYPE/TABLE/INDEX/FK é o gerado pelo Prisma.

-- CreateEnum
CREATE TYPE "SaasSuspensionReason" AS ENUM ('delinquency', 'chargeback', 'admin');

-- CreateEnum
CREATE TYPE "SaasAttemptStatus" AS ENUM ('initiated', 'pending', 'approved', 'rejected', 'cancelled', 'expired', 'refunded', 'partially_refunded', 'charged_back');

-- CreateEnum
CREATE TYPE "SaasWebhookStatus" AS ENUM ('received', 'processed', 'ignored', 'failed');

-- CreateEnum
CREATE TYPE "SaasReconciliationKind" AS ENUM ('payment_after_terminal', 'payment_while_cancelling', 'payment_blocked_review', 'payment_on_closed_charge', 'payment_after_period', 'payment_not_applied', 'amount_mismatch', 'unknown_attempt', 'unknown_status', 'chargeback_review', 'partial_refund_review');

-- CreateEnum
CREATE TYPE "SaasReconciliationStatus" AS ENUM ('open', 'resolved');

-- AlterTable
ALTER TABLE "SaasSubscription" ADD COLUMN     "suspensionReason" "SaasSuspensionReason";

-- CreateTable
CREATE TABLE "SaasPaymentAttempt" (
    "id" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "status" "SaasAttemptStatus" NOT NULL DEFAULT 'initiated',
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "failureCode" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasPaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "eventTimestamp" TIMESTAMP(3) NOT NULL,
    "payloadDigest" TEXT NOT NULL,
    "status" "SaasWebhookStatus" NOT NULL DEFAULT 'received',
    "processingAttempts" INTEGER NOT NULL DEFAULT 0,
    "failureCode" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "SaasWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasReconciliationItem" (
    "id" TEXT NOT NULL,
    "kind" "SaasReconciliationKind" NOT NULL,
    "status" "SaasReconciliationStatus" NOT NULL DEFAULT 'open',
    "subscriptionId" TEXT,
    "chargeId" TEXT,
    "attemptId" TEXT,
    "webhookEventId" TEXT,
    "dedupKey" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByUserId" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "SaasReconciliationItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasPaymentAttempt_idempotencyKey_key" ON "SaasPaymentAttempt"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SaasPaymentAttempt_chargeId_status_idx" ON "SaasPaymentAttempt"("chargeId", "status");

-- CreateIndex
CREATE INDEX "SaasPaymentAttempt_status_lastCheckedAt_idx" ON "SaasPaymentAttempt"("status", "lastCheckedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SaasPaymentAttempt_provider_externalId_key" ON "SaasPaymentAttempt"("provider", "externalId");

-- CreateIndex
CREATE INDEX "SaasWebhookEvent_status_receivedAt_idx" ON "SaasWebhookEvent"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SaasWebhookEvent_provider_eventId_key" ON "SaasWebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "SaasReconciliationItem_dedupKey_key" ON "SaasReconciliationItem"("dedupKey");

-- CreateIndex
CREATE INDEX "SaasReconciliationItem_status_kind_idx" ON "SaasReconciliationItem"("status", "kind");

-- CreateIndex
CREATE INDEX "SaasReconciliationItem_subscriptionId_idx" ON "SaasReconciliationItem"("subscriptionId");

-- AddForeignKey
ALTER TABLE "SaasPaymentAttempt" ADD CONSTRAINT "SaasPaymentAttempt_chargeId_subscriptionId_fkey" FOREIGN KEY ("chargeId", "subscriptionId") REFERENCES "SaasCharge"("id", "subscriptionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasPaymentAttempt" ADD CONSTRAINT "SaasPaymentAttempt_subscriptionId_organizationId_fkey" FOREIGN KEY ("subscriptionId", "organizationId") REFERENCES "SaasSubscription"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasReconciliationItem" ADD CONSTRAINT "SaasReconciliationItem_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasReconciliationItem" ADD CONSTRAINT "SaasReconciliationItem_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "SaasCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasReconciliationItem" ADD CONSTRAINT "SaasReconciliationItem_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "SaasPaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasReconciliationItem" ADD CONSTRAINT "SaasReconciliationItem_webhookEventId_fkey" FOREIGN KEY ("webhookEventId") REFERENCES "SaasWebhookEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Suspensão: o motivo existe se, e somente se, a assinatura está suspensa.
-- Só a suspensão por inadimplência pode encerrar sozinha.
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_suspension_reason_matches"
  CHECK (("status" = 'suspended') = ("suspensionReason" IS NOT NULL));

CREATE OR REPLACE FUNCTION saas_subscription_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
    OR NEW."holderUserId" IS DISTINCT FROM OLD."holderUserId"
    OR NEW."billingCycle" IS DISTINCT FROM OLD."billingCycle"
    OR NEW."consentQuoteHash" IS DISTINCT FROM OLD."consentQuoteHash"
    OR NEW."consentAt" IS DISTINCT FROM OLD."consentAt"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_subscription_identity'
      USING ERRCODE = '55000';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'pending_payment' AND NEW."status" IN ('active', 'abandoned'))
      OR (OLD."status" = 'active' AND NEW."status" IN
            ('past_due', 'cancel_at_period_end', 'suspended', 'refunded'))
      OR (OLD."status" = 'past_due' AND NEW."status" IN
            ('active', 'read_only', 'suspended', 'refunded'))
      OR (OLD."status" = 'read_only' AND NEW."status" IN
            ('active', 'suspended', 'refunded'))
      OR (OLD."status" = 'suspended' AND NEW."status" IN
            ('active', 'ended', 'refunded'))
      OR (OLD."status" = 'cancel_at_period_end' AND NEW."status" IN
            ('active', 'ended', 'suspended', 'refunded'))
    ) THEN
      RAISE EXCEPTION 'saas_subscription_transition: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
    -- Chargeback e suspensão administrativa esperam decisão humana: não
    -- encerram sozinhas.
    IF OLD."status" = 'suspended' AND NEW."status" = 'ended'
      AND OLD."suspensionReason" IS DISTINCT FROM 'delinquency'
    THEN
      RAISE EXCEPTION 'saas_subscription_suspension_needs_review'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  -- Período já definido nunca recua.
  IF OLD."currentPeriodStart" IS NOT NULL AND (
    NEW."currentPeriodStart" IS NULL
    OR NEW."currentPeriodEnd" IS NULL
    OR NEW."currentPeriodStart" < OLD."currentPeriodStart"
    OR NEW."currentPeriodEnd" < OLD."currentPeriodEnd"
  ) THEN
    RAISE EXCEPTION 'saas_subscription_period_regress'
      USING ERRCODE = '55000';
  END IF;

  -- Pacote só muda para o agendado e junto com o início de um período novo.
  IF NEW."packageCode" IS DISTINCT FROM OLD."packageCode" THEN
    IF OLD."pendingPackageCode" IS NULL
      OR NEW."packageCode" IS DISTINCT FROM OLD."pendingPackageCode"
      OR NEW."pendingPackageCode" IS NOT NULL
      OR NEW."currentPeriodStart" IS NULL
      OR OLD."currentPeriodStart" IS NULL
      OR NEW."currentPeriodStart" <= OLD."currentPeriodStart"
    THEN
      RAISE EXCEPTION 'saas_subscription_package_frozen'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  -- Período novo (ativação ou renovação) só existe com a cobrança paga que o
  -- cobre, do mesmo pacote. Assinatura sem pagamento confirmado não vira ativa.
  IF NEW."currentPeriodStart" IS NOT NULL AND (
    NEW."currentPeriodStart" IS DISTINCT FROM OLD."currentPeriodStart"
    OR NEW."currentPeriodEnd" IS DISTINCT FROM OLD."currentPeriodEnd"
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM "SaasCharge"
      WHERE "subscriptionId" = NEW."id"
        AND "periodStart" = NEW."currentPeriodStart"
        AND "periodEnd" = NEW."currentPeriodEnd"
        AND "packageCode" = NEW."packageCode"
        AND "status" = 'paid'
    ) THEN
      RAISE EXCEPTION 'saas_subscription_unpaid_period'
        USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Tentativa de pagamento
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasPaymentAttempt"
  ADD CONSTRAINT "SaasPaymentAttempt_amount_positive" CHECK ("amountCents" > 0);

ALTER TABLE "SaasPaymentAttempt"
  ADD CONSTRAINT "SaasPaymentAttempt_currency_brl" CHECK ("currency" = 'BRL');

ALTER TABLE "SaasPaymentAttempt"
  ADD CONSTRAINT "SaasPaymentAttempt_keys_not_blank"
  CHECK (length("provider") > 0 AND length("idempotencyKey") > 0
         AND ("externalId" IS NULL OR length("externalId") > 0));

-- Depois de criada no provedor, a tentativa tem identificador externo.
ALTER TABLE "SaasPaymentAttempt"
  ADD CONSTRAINT "SaasPaymentAttempt_external_id_after_create"
  CHECK (
    "status" NOT IN ('pending', 'approved', 'refunded', 'partially_refunded',
                     'charged_back')
    OR "externalId" IS NOT NULL
  );

-- Uma tentativa em andamento por cobrança.
CREATE UNIQUE INDEX "SaasPaymentAttempt_one_in_flight_per_charge"
  ON "SaasPaymentAttempt" ("chargeId")
  WHERE "status" IN ('initiated', 'pending');

CREATE OR REPLACE FUNCTION saas_attempt_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  charge record;
BEGIN
  IF NEW."status" <> 'initiated' OR NEW."externalId" IS NOT NULL THEN
    RAISE EXCEPTION 'saas_attempt_must_start_initiated'
      USING ERRCODE = '23514';
  END IF;
  SELECT "status", "amountCents", "currency", "organizationId"
    INTO charge
  FROM "SaasCharge"
  WHERE "id" = NEW."chargeId";
  IF charge."status" IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'saas_attempt_charge_not_open'
      USING ERRCODE = '23514';
  END IF;
  -- Valor e moeda da tentativa são os da cobrança congelada.
  IF charge."amountCents" <> NEW."amountCents"
    OR charge."currency" <> NEW."currency"
    OR charge."organizationId" <> NEW."organizationId"
  THEN
    RAISE EXCEPTION 'saas_attempt_charge_mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_attempt_insert_guard
  BEFORE INSERT ON "SaasPaymentAttempt"
  FOR EACH ROW EXECUTE FUNCTION saas_attempt_insert_guard();

CREATE OR REPLACE FUNCTION saas_attempt_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."chargeId" IS DISTINCT FROM OLD."chargeId"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."provider" IS DISTINCT FROM OLD."provider"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."amountCents" IS DISTINCT FROM OLD."amountCents"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_attempt_frozen'
      USING ERRCODE = '55000';
  END IF;
  -- O identificador externo é gravado uma vez e não muda.
  IF OLD."externalId" IS NOT NULL
    AND NEW."externalId" IS DISTINCT FROM OLD."externalId"
  THEN
    RAISE EXCEPTION 'saas_attempt_frozen'
      USING ERRCODE = '55000';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'initiated' AND NEW."status" IN
         ('pending', 'approved', 'rejected', 'cancelled', 'expired'))
      OR (OLD."status" = 'pending' AND NEW."status" IN
         ('approved', 'rejected', 'cancelled', 'expired'))
      OR (OLD."status" = 'approved' AND NEW."status" IN
         ('refunded', 'partially_refunded', 'charged_back'))
      OR (OLD."status" = 'partially_refunded' AND NEW."status" IN
         ('refunded', 'charged_back'))
    ) THEN
      RAISE EXCEPTION 'saas_attempt_status_transition: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_attempt_update_guard
  BEFORE UPDATE ON "SaasPaymentAttempt"
  FOR EACH ROW EXECUTE FUNCTION saas_attempt_update_guard();

CREATE TRIGGER saas_attempt_no_delete
  BEFORE DELETE ON "SaasPaymentAttempt"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

-- ---------------------------------------------------------------------------
-- Caixa de entrada de eventos: identidade congelada, estado só avança.
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasWebhookEvent"
  ADD CONSTRAINT "SaasWebhookEvent_digest_sha256"
  CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SaasWebhookEvent"
  ADD CONSTRAINT "SaasWebhookEvent_keys_not_blank"
  CHECK (length("provider") > 0 AND length("eventId") BETWEEN 1 AND 200
         AND length("externalId") > 0 AND length("eventType") > 0);

CREATE OR REPLACE FUNCTION saas_webhook_event_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."provider" IS DISTINCT FROM OLD."provider"
    OR NEW."eventId" IS DISTINCT FROM OLD."eventId"
    OR NEW."externalId" IS DISTINCT FROM OLD."externalId"
    OR NEW."eventType" IS DISTINCT FROM OLD."eventType"
    OR NEW."eventTimestamp" IS DISTINCT FROM OLD."eventTimestamp"
    OR NEW."payloadDigest" IS DISTINCT FROM OLD."payloadDigest"
    OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt"
  THEN
    RAISE EXCEPTION 'saas_webhook_event_frozen'
      USING ERRCODE = '55000';
  END IF;
  IF NEW."processingAttempts" < OLD."processingAttempts" THEN
    RAISE EXCEPTION 'saas_webhook_event_frozen'
      USING ERRCODE = '55000';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'received' AND NEW."status" IN ('processed', 'ignored', 'failed'))
      OR (OLD."status" = 'failed' AND NEW."status" IN ('processed', 'ignored'))
    ) THEN
      RAISE EXCEPTION 'saas_webhook_event_status_transition: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_webhook_event_update_guard
  BEFORE UPDATE ON "SaasWebhookEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_webhook_event_update_guard();

CREATE TRIGGER saas_webhook_event_no_delete
  BEFORE DELETE ON "SaasWebhookEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

-- ---------------------------------------------------------------------------
-- Pendência de conciliação: só um humano a resolve, e uma vez.
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasReconciliationItem"
  ADD CONSTRAINT "SaasReconciliationItem_resolved_matches"
  CHECK (("status" = 'resolved') = ("resolvedAt" IS NOT NULL));

ALTER TABLE "SaasReconciliationItem"
  ADD CONSTRAINT "SaasReconciliationItem_has_reference"
  CHECK (num_nonnulls("subscriptionId", "chargeId", "attemptId", "webhookEventId") >= 1);

ALTER TABLE "SaasReconciliationItem"
  ADD CONSTRAINT "SaasReconciliationItem_dedup_key_len"
  CHECK (length("dedupKey") BETWEEN 1 AND 250);

ALTER TABLE "SaasReconciliationItem"
  ADD CONSTRAINT "SaasReconciliationItem_detail_object"
  CHECK (jsonb_typeof("detail") = 'object');

CREATE OR REPLACE FUNCTION saas_reconciliation_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."chargeId" IS DISTINCT FROM OLD."chargeId"
    OR NEW."attemptId" IS DISTINCT FROM OLD."attemptId"
    OR NEW."webhookEventId" IS DISTINCT FROM OLD."webhookEventId"
    OR NEW."dedupKey" IS DISTINCT FROM OLD."dedupKey"
    OR NEW."detail" IS DISTINCT FROM OLD."detail"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_reconciliation_frozen'
      USING ERRCODE = '55000';
  END IF;
  IF OLD."status" = 'resolved' THEN
    RAISE EXCEPTION 'saas_reconciliation_resolved_is_final'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_reconciliation_update_guard
  BEFORE UPDATE ON "SaasReconciliationItem"
  FOR EACH ROW EXECUTE FUNCTION saas_reconciliation_update_guard();

CREATE TRIGGER saas_reconciliation_no_delete
  BEFORE DELETE ON "SaasReconciliationItem"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
