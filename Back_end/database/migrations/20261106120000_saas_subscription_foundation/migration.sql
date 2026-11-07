-- Feature-015.1 — fundação das assinaturas SaaS (D18). Somente aditiva.
--
-- Cria SaasSubscription, SaasCharge e SaasBillingEvent, independentes de
-- Invoice, Payment, Client e Tenant. Nada aqui concede direito pago: o
-- resolvedor de direitos continua lendo SaasPackageAssignment. Não altera
-- dados nem tabelas existentes. Reversão: down.sql desta pasta (as tabelas
-- novas estão vazias; o arquivo não é executado pelo `migrate deploy`).
--
-- O trecho de CREATE TYPE/TABLE/INDEX/FK é o gerado pelo Prisma. As regras de
-- integridade (índices parciais, checks e triggers) vêm depois.

-- CreateEnum
CREATE TYPE "SaasSubscriptionStatus" AS ENUM ('pending_payment', 'active', 'past_due', 'cancel_at_period_end', 'read_only', 'suspended', 'ended', 'refunded', 'abandoned');

-- CreateEnum
CREATE TYPE "SaasBillingCycle" AS ENUM ('monthly', 'yearly');

-- CreateEnum
CREATE TYPE "SaasChargeStatus" AS ENUM ('open', 'paid', 'void', 'expired', 'refunded', 'partially_refunded', 'charged_back');

-- CreateEnum
CREATE TYPE "SaasBillingEventSource" AS ENUM ('provider_webhook', 'job', 'customer', 'admin');

-- CreateTable
CREATE TABLE "SaasSubscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "offerVersionId" TEXT NOT NULL,
    "holderUserId" TEXT NOT NULL,
    "packageCode" "SaasPackageCode" NOT NULL,
    "billingCycle" "SaasBillingCycle" NOT NULL,
    "status" "SaasSubscriptionStatus" NOT NULL DEFAULT 'pending_payment',
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "consentQuoteHash" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasCharge" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "lines" JSONB NOT NULL,
    "status" "SaasChargeStatus" NOT NULL DEFAULT 'open',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasBillingEvent" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "chargeId" TEXT,
    "source" "SaasBillingEventSource" NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromStatus" "SaasSubscriptionStatus",
    "toStatus" "SaasSubscriptionStatus",
    "payloadDigest" TEXT,
    "safeFields" JSONB NOT NULL DEFAULT '{}',
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasBillingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasSubscription_idempotencyKey_key" ON "SaasSubscription"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SaasSubscription_organizationId_productId_idx" ON "SaasSubscription"("organizationId", "productId");

-- CreateIndex
CREATE INDEX "SaasSubscription_productId_idx" ON "SaasSubscription"("productId");

-- CreateIndex
CREATE INDEX "SaasSubscription_offerVersionId_idx" ON "SaasSubscription"("offerVersionId");

-- CreateIndex
CREATE INDEX "SaasSubscription_holderUserId_idx" ON "SaasSubscription"("holderUserId");

-- CreateIndex
CREATE UNIQUE INDEX "SaasSubscription_id_organizationId_key" ON "SaasSubscription"("id", "organizationId");

-- CreateIndex
CREATE INDEX "SaasCharge_organizationId_idx" ON "SaasCharge"("organizationId");

-- CreateIndex
CREATE INDEX "SaasCharge_status_dueAt_idx" ON "SaasCharge"("status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "SaasCharge_subscriptionId_periodStart_key" ON "SaasCharge"("subscriptionId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "SaasCharge_id_subscriptionId_key" ON "SaasCharge"("id", "subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "SaasBillingEvent_dedupKey_key" ON "SaasBillingEvent"("dedupKey");

-- CreateIndex
CREATE INDEX "SaasBillingEvent_subscriptionId_createdAt_idx" ON "SaasBillingEvent"("subscriptionId", "createdAt");

-- CreateIndex
CREATE INDEX "SaasBillingEvent_chargeId_idx" ON "SaasBillingEvent"("chargeId");

-- AddForeignKey
ALTER TABLE "SaasSubscription" ADD CONSTRAINT "SaasSubscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasSubscription" ADD CONSTRAINT "SaasSubscription_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasSubscription" ADD CONSTRAINT "SaasSubscription_offerVersionId_fkey" FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasCharge" ADD CONSTRAINT "SaasCharge_subscriptionId_organizationId_fkey" FOREIGN KEY ("subscriptionId", "organizationId") REFERENCES "SaasSubscription"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasBillingEvent" ADD CONSTRAINT "SaasBillingEvent_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasBillingEvent" ADD CONSTRAINT "SaasBillingEvent_chargeId_subscriptionId_fkey" FOREIGN KEY ("chargeId", "subscriptionId") REFERENCES "SaasCharge"("id", "subscriptionId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- Assinatura: uma viva por organização e produto. Estados terminais
-- (ended, refunded, abandoned) liberam uma nova assinatura.
CREATE UNIQUE INDEX "SaasSubscription_live_org_product_key"
  ON "SaasSubscription" ("organizationId", "productId")
  WHERE "status" IN ('pending_payment', 'active', 'past_due',
                     'cancel_at_period_end', 'read_only', 'suspended');

ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_period_pair"
  CHECK (
    ("currentPeriodStart" IS NULL) = ("currentPeriodEnd" IS NULL)
    AND ("currentPeriodEnd" IS NULL OR "currentPeriodEnd" > "currentPeriodStart")
  );

-- Só pending_payment e abandoned existem sem período pago.
ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_status_needs_period"
  CHECK (
    "status" IN ('pending_payment', 'abandoned')
    OR "currentPeriodStart" IS NOT NULL
  );

ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_consent_hash_sha256"
  CHECK ("consentQuoteHash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_keys_not_blank"
  CHECK (length("idempotencyKey") > 0 AND length("holderUserId") > 0);

-- Cobrança: uma por período (unique acima), uma aberta por assinatura.
CREATE UNIQUE INDEX "SaasCharge_one_open_per_subscription"
  ON "SaasCharge" ("subscriptionId")
  WHERE "status" = 'open';

-- Valor sempre positivo (o Free nunca gera cobrança), inteiro (INTEGER) e em BRL.
ALTER TABLE "SaasCharge"
  ADD CONSTRAINT "SaasCharge_amount_positive" CHECK ("amountCents" > 0);

ALTER TABLE "SaasCharge"
  ADD CONSTRAINT "SaasCharge_currency_brl" CHECK ("currency" = 'BRL');

ALTER TABLE "SaasCharge"
  ADD CONSTRAINT "SaasCharge_period_order" CHECK ("periodEnd" > "periodStart");

-- paidAt existe se, e somente se, a cobrança chegou a ser paga.
ALTER TABLE "SaasCharge"
  ADD CONSTRAINT "SaasCharge_paid_at_matches_status"
  CHECK (
    ("status" IN ('paid', 'refunded', 'partially_refunded', 'charged_back'))
    = ("paidAt" IS NOT NULL)
  );

-- Evento: chave de idempotência obrigatória, digest sha256, objeto em safeFields.
ALTER TABLE "SaasBillingEvent"
  ADD CONSTRAINT "SaasBillingEvent_dedup_key_len"
  CHECK (length("dedupKey") BETWEEN 1 AND 200 AND length("type") > 0);

ALTER TABLE "SaasBillingEvent"
  ADD CONSTRAINT "SaasBillingEvent_digest_sha256"
  CHECK ("payloadDigest" IS NULL OR "payloadDigest" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SaasBillingEvent"
  ADD CONSTRAINT "SaasBillingEvent_safe_fields_object"
  CHECK (jsonb_typeof("safeFields") = 'object');

-- A FK composta (chargeId, subscriptionId) não vale com subscriptionId nulo.
ALTER TABLE "SaasBillingEvent"
  ADD CONSTRAINT "SaasBillingEvent_charge_needs_subscription"
  CHECK ("chargeId" IS NULL OR "subscriptionId" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- Assinatura: nasce pendente, na versão ligada à organização e com preço.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_subscription_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound text;
  snap jsonb;
  price text;
BEGIN
  -- Nenhuma assinatura nasce com direito ou período pago.
  IF NEW."status" <> 'pending_payment' THEN
    RAISE EXCEPTION 'saas_subscription_must_start_pending'
      USING ERRCODE = '23514';
  END IF;

  SELECT "offerVersionId" INTO bound
  FROM "SaasOrganizationProduct"
  WHERE "organizationId" = NEW."organizationId"
    AND "productId" = NEW."productId";
  IF bound IS NULL OR bound IS DISTINCT FROM NEW."offerVersionId" THEN
    RAISE EXCEPTION 'saas_version_mismatch'
      USING ERRCODE = '23514';
  END IF;

  SELECT "snapshot" INTO snap
  FROM "SaasOfferVersion"
  WHERE "id" = NEW."offerVersionId"
    AND "productId" = NEW."productId"
    AND "limitsApproved" = true
    AND "publishedAt" IS NOT NULL;
  IF snap IS NULL THEN
    RAISE EXCEPTION 'saas_subscription_version_not_published'
      USING ERRCODE = '23514';
  END IF;

  IF snap #>> '{pricing,currency}' IS DISTINCT FROM 'BRL' THEN
    RAISE EXCEPTION 'saas_subscription_version_unpriced'
      USING ERRCODE = '23514';
  END IF;
  price := snap #>> ARRAY[
    'pricing', 'packages', NEW."packageCode"::text,
    CASE NEW."billingCycle" WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END
  ];
  IF price IS NULL OR price !~ '^[0-9]+$' OR price::bigint <= 0 THEN
    RAISE EXCEPTION 'saas_subscription_version_unpriced'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_subscription_insert_guard
  BEFORE INSERT ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_subscription_insert_guard();

-- Identidade e consentimento não mudam; estado terminal não reabre.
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
    OR NEW."consentQuoteHash" IS DISTINCT FROM OLD."consentQuoteHash"
    OR NEW."consentAt" IS DISTINCT FROM OLD."consentAt"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_subscription_identity'
      USING ERRCODE = '55000';
  END IF;
  IF OLD."status" IN ('ended', 'refunded', 'abandoned')
    AND NEW."status" IS DISTINCT FROM OLD."status"
  THEN
    RAISE EXCEPTION 'saas_subscription_terminal'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_subscription_update_guard
  BEFORE UPDATE ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_subscription_update_guard();

-- Histórico financeiro não se apaga (exceto manutenção explícita, como o resto do Saas*).
CREATE TRIGGER saas_subscription_no_delete
  BEFORE DELETE ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

CREATE TRIGGER saas_charge_no_delete
  BEFORE DELETE ON "SaasCharge"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

-- Evento: só entra linha nova.
CREATE TRIGGER saas_billing_event_immutable
  BEFORE UPDATE OR DELETE ON "SaasBillingEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

-- ---------------------------------------------------------------------------
-- Cobrança: linhas fecham o total; valor e período congelados.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_charge_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  line jsonb;
  total bigint := 0;
BEGIN
  IF jsonb_typeof(NEW."lines") <> 'array' OR jsonb_array_length(NEW."lines") = 0 THEN
    RAISE EXCEPTION 'saas_charge_lines_invalid'
      USING ERRCODE = '23514';
  END IF;
  FOR line IN SELECT * FROM jsonb_array_elements(NEW."lines") LOOP
    IF jsonb_typeof(line) <> 'object'
      OR jsonb_typeof(line -> 'amountCents') <> 'number'
      OR (line ->> 'amountCents') !~ '^[0-9]+$'
      OR (line ->> 'amountCents')::bigint <= 0
    THEN
      RAISE EXCEPTION 'saas_charge_lines_invalid'
        USING ERRCODE = '23514';
    END IF;
    total := total + (line ->> 'amountCents')::bigint;
  END LOOP;
  IF total <> NEW."amountCents" THEN
    RAISE EXCEPTION 'saas_charge_total_mismatch'
      USING ERRCODE = '23514';
  END IF;
  -- Cobrança nasce aberta e só em assinatura que ainda pode ser cobrada.
  IF NEW."status" <> 'open' THEN
    RAISE EXCEPTION 'saas_charge_must_start_open'
      USING ERRCODE = '23514';
  END IF;
  IF (SELECT "status" FROM "SaasSubscription" WHERE "id" = NEW."subscriptionId")
    IN ('ended', 'refunded', 'abandoned')
  THEN
    RAISE EXCEPTION 'saas_charge_subscription_terminal'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_charge_insert_guard
  BEFORE INSERT ON "SaasCharge"
  FOR EACH ROW EXECUTE FUNCTION saas_charge_insert_guard();

CREATE OR REPLACE FUNCTION saas_charge_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."periodStart" IS DISTINCT FROM OLD."periodStart"
    OR NEW."periodEnd" IS DISTINCT FROM OLD."periodEnd"
    OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt"
    OR NEW."amountCents" IS DISTINCT FROM OLD."amountCents"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."lines" IS DISTINCT FROM OLD."lines"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_charge_frozen'
      USING ERRCODE = '55000';
  END IF;
  -- void, expired, refunded e charged_back são finais; open não volta.
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF OLD."status" IN ('void', 'expired', 'refunded', 'charged_back')
      OR NEW."status" = 'open'
    THEN
      RAISE EXCEPTION 'saas_charge_status_transition'
        USING ERRCODE = '55000';
    END IF;
  END IF;
  IF OLD."paidAt" IS NOT NULL AND NEW."paidAt" IS DISTINCT FROM OLD."paidAt" THEN
    RAISE EXCEPTION 'saas_charge_frozen'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_charge_update_guard
  BEFORE UPDATE ON "SaasCharge"
  FOR EACH ROW EXECUTE FUNCTION saas_charge_update_guard();
