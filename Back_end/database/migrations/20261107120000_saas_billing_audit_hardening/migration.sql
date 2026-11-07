-- Feature-015 — correções da auditoria 015.1–015.3. Aditiva, sem dados.
--
-- M1  O livro financeiro deixa de aceitar o desvio `saas.maintenance`: o
--     parâmetro de sessão é ligável por qualquer conexão e, ligado, liberava
--     DELETE em todas as tabelas de dinheiro. Agora DELETE, UPDATE (onde era
--     proibido) e TRUNCATE são recusados sem exceção. Limpeza de teste é feita
--     só em banco descartável (`session_replication_role`, ver
--     `ledger-test-support.ts`).
-- B1  Transições por SQL direto: cobrança só vira `paid` com tentativa aprovada
--     do mesmo valor, nunca volta de `partially_refunded` para `paid`, e a
--     assinatura só volta a `active` com período novo pago ou, depois de
--     chargeback ou suspensão administrativa, com uma autorização gravada em
--     `SaasAdminAction` (autor Master admin ativo e humano, motivo, uso único).
-- M2/B2 Dois motivos novos de pendência de conciliação (só enum; o código os usa).
--
-- Pré-condição: as migrations 20261106120000, 20261106180000 e 20261106230000
-- aplicadas. Não há coluna NOT NULL nova nem CHECK sobre linhas existentes, então
-- o conteúdo das tabelas SaaS não impede a aplicação. Se houver cobrança `paid`
-- sem tentativa aprovada (só possível por SQL direto), ela continua como está;
-- a regra vale para as próximas transições.
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).

-- AlterEnum
ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'non_current_reversal_review';
ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'webhook_processing_failed';

-- CreateTable
CREATE TABLE "SaasAdminAction" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "SaasAdminAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SaasAdminAction_subscriptionId_idx" ON "SaasAdminAction"("subscriptionId");

-- AddForeignKey
ALTER TABLE "SaasAdminAction" ADD CONSTRAINT "SaasAdminAction_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- Uma autorização ainda não usada por assinatura.
CREATE UNIQUE INDEX "SaasAdminAction_one_open_per_subscription"
  ON "SaasAdminAction" ("subscriptionId")
  WHERE "consumedAt" IS NULL;

ALTER TABLE "SaasAdminAction"
  ADD CONSTRAINT "SaasAdminAction_action_known" CHECK ("action" = 'reinstate');

ALTER TABLE "SaasAdminAction"
  ADD CONSTRAINT "SaasAdminAction_reason_len" CHECK (length(btrim("reason")) >= 10);

-- ---------------------------------------------------------------------------
-- Livro financeiro: nada é apagado, truncado ou (onde já era proibido)
-- atualizado. Sem desvio por parâmetro de sessão.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_ledger_reject_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'saas_ledger_immutable: % em %', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS saas_subscription_no_delete ON "SaasSubscription";
CREATE TRIGGER saas_subscription_no_delete
  BEFORE DELETE ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

DROP TRIGGER IF EXISTS saas_charge_no_delete ON "SaasCharge";
CREATE TRIGGER saas_charge_no_delete
  BEFORE DELETE ON "SaasCharge"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

DROP TRIGGER IF EXISTS saas_billing_event_immutable ON "SaasBillingEvent";
CREATE TRIGGER saas_billing_event_immutable
  BEFORE UPDATE OR DELETE ON "SaasBillingEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

DROP TRIGGER IF EXISTS saas_attempt_no_delete ON "SaasPaymentAttempt";
CREATE TRIGGER saas_attempt_no_delete
  BEFORE DELETE ON "SaasPaymentAttempt"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

DROP TRIGGER IF EXISTS saas_webhook_event_no_delete ON "SaasWebhookEvent";
CREATE TRIGGER saas_webhook_event_no_delete
  BEFORE DELETE ON "SaasWebhookEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

DROP TRIGGER IF EXISTS saas_reconciliation_no_delete ON "SaasReconciliationItem";
CREATE TRIGGER saas_reconciliation_no_delete
  BEFORE DELETE ON "SaasReconciliationItem"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

CREATE TRIGGER saas_admin_action_no_delete
  BEFORE DELETE ON "SaasAdminAction"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();

-- TRUNCATE não dispara gatilho de linha: um gatilho de comando para cada tabela.
CREATE TRIGGER saas_subscription_no_truncate
  BEFORE TRUNCATE ON "SaasSubscription"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_charge_no_truncate
  BEFORE TRUNCATE ON "SaasCharge"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_billing_event_no_truncate
  BEFORE TRUNCATE ON "SaasBillingEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_attempt_no_truncate
  BEFORE TRUNCATE ON "SaasPaymentAttempt"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_webhook_event_no_truncate
  BEFORE TRUNCATE ON "SaasWebhookEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_reconciliation_no_truncate
  BEFORE TRUNCATE ON "SaasReconciliationItem"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_admin_action_no_truncate
  BEFORE TRUNCATE ON "SaasAdminAction"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

-- ---------------------------------------------------------------------------
-- Autorização administrativa: autor comprovável e uso único.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_admin_action_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sub record;
BEGIN
  IF NEW."consumedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'saas_admin_action_must_start_open'
      USING ERRCODE = '23514';
  END IF;
  -- O autor precisa ser uma pessoa (não agente de IA), ativa e Master admin.
  IF NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE "id" = NEW."actorUserId"
      AND "isMasterAdmin" = true
      AND "active" = true
      AND "kind"::text = 'HUMAN'
  ) THEN
    RAISE EXCEPTION 'saas_admin_action_actor_not_authorized'
      USING ERRCODE = '42501';
  END IF;
  SELECT "status", "suspensionReason" INTO sub
  FROM "SaasSubscription" WHERE "id" = NEW."subscriptionId";
  IF sub."status" IS DISTINCT FROM 'suspended'
    OR sub."suspensionReason" IS NULL
    OR sub."suspensionReason" = 'delinquency'
  THEN
    RAISE EXCEPTION 'saas_admin_action_subscription_not_reviewable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_admin_action_insert_guard
  BEFORE INSERT ON "SaasAdminAction"
  FOR EACH ROW EXECUTE FUNCTION saas_admin_action_insert_guard();

-- Só `consumedAt` muda, de nulo para um instante, uma vez.
CREATE OR REPLACE FUNCTION saas_admin_action_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."action" IS DISTINCT FROM OLD."action"
    OR NEW."actorUserId" IS DISTINCT FROM OLD."actorUserId"
    OR NEW."reason" IS DISTINCT FROM OLD."reason"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR OLD."consumedAt" IS NOT NULL
    OR NEW."consumedAt" IS NULL
  THEN
    RAISE EXCEPTION 'saas_admin_action_frozen'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_admin_action_update_guard
  BEFORE UPDATE ON "SaasAdminAction"
  FOR EACH ROW EXECUTE FUNCTION saas_admin_action_update_guard();

-- ---------------------------------------------------------------------------
-- Assinatura: voltar a `active` exige evidência financeira ou autorização.
-- ---------------------------------------------------------------------------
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

    IF NEW."status" = 'active' THEN
      IF OLD."status" IN ('past_due', 'read_only')
        OR (OLD."status" = 'suspended' AND OLD."suspensionReason" = 'delinquency')
      THEN
        -- Voltar de atraso ou inadimplência exige período novo (pago: conferido
        -- mais abaixo contra a cobrança paga que o cobre).
        IF OLD."currentPeriodEnd" IS NULL OR NEW."currentPeriodEnd" IS NULL
          OR NEW."currentPeriodEnd" <= OLD."currentPeriodEnd"
        THEN
          RAISE EXCEPTION 'saas_subscription_reactivation_needs_payment'
            USING ERRCODE = '55000';
        END IF;
      ELSIF OLD."status" = 'suspended' THEN
        -- Chargeback ou suspensão administrativa: autorização gravada, uso único.
        UPDATE "SaasAdminAction"
        SET "consumedAt" = clock_timestamp()
        WHERE "id" = (
          SELECT "id" FROM "SaasAdminAction"
          WHERE "subscriptionId" = OLD."id"
            AND "action" = 'reinstate'
            AND "consumedAt" IS NULL
          ORDER BY "createdAt"
          LIMIT 1
        );
        IF NOT FOUND THEN
          RAISE EXCEPTION 'saas_subscription_reinstate_needs_authorization'
            USING ERRCODE = '42501';
        END IF;
      END IF;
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
-- Cobrança: matriz de status e evidência de pagamento.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_charge_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."packageCode" IS DISTINCT FROM OLD."packageCode"
    OR NEW."billingCycle" IS DISTINCT FROM OLD."billingCycle"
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

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'open' AND NEW."status" IN ('paid', 'void', 'expired'))
      OR (OLD."status" = 'paid' AND NEW."status" IN
            ('partially_refunded', 'refunded', 'charged_back'))
      OR (OLD."status" = 'partially_refunded' AND NEW."status" IN
            ('refunded', 'charged_back'))
    ) THEN
      RAISE EXCEPTION 'saas_charge_status_transition: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
    -- Pago só com uma tentativa aprovada, do mesmo valor, já com identificador
    -- do provedor. O banco não prova o provedor, mas recusa pagamento sem rastro.
    IF NEW."status" = 'paid' AND NOT EXISTS (
      SELECT 1 FROM "SaasPaymentAttempt"
      WHERE "chargeId" = NEW."id"
        AND "status" IN ('approved', 'refunded', 'partially_refunded', 'charged_back')
        AND "externalId" IS NOT NULL
        AND "amountCents" = NEW."amountCents"
        AND "currency" = NEW."currency"
    ) THEN
      RAISE EXCEPTION 'saas_charge_payment_not_evidenced'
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
