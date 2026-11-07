-- Reversão manual da correção de auditoria da Feature-015 (não é executada
-- pelo `migrate deploy`). Só em banco descartável ou com as tabelas SaaS
-- vazias. Restaura as guardas da 015.2/015.3 e o desvio `saas.maintenance` nas
-- tabelas do livro (o estado anterior à correção). Os dois valores novos de
-- "SaasReconciliationKind" não podem ser removidos de um enum no PostgreSQL:
-- ficam, sem efeito. Depois, apagar a linha desta migration em
-- `_prisma_migrations`.
BEGIN;
DROP TABLE IF EXISTS "SaasAdminAction";
DROP FUNCTION IF EXISTS saas_admin_action_insert_guard();
DROP FUNCTION IF EXISTS saas_admin_action_update_guard();

DROP TRIGGER IF EXISTS saas_subscription_no_truncate ON "SaasSubscription";
DROP TRIGGER IF EXISTS saas_charge_no_truncate ON "SaasCharge";
DROP TRIGGER IF EXISTS saas_billing_event_no_truncate ON "SaasBillingEvent";
DROP TRIGGER IF EXISTS saas_attempt_no_truncate ON "SaasPaymentAttempt";
DROP TRIGGER IF EXISTS saas_webhook_event_no_truncate ON "SaasWebhookEvent";
DROP TRIGGER IF EXISTS saas_reconciliation_no_truncate ON "SaasReconciliationItem";

DROP TRIGGER IF EXISTS saas_subscription_no_delete ON "SaasSubscription";
CREATE TRIGGER saas_subscription_no_delete BEFORE DELETE ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP TRIGGER IF EXISTS saas_charge_no_delete ON "SaasCharge";
CREATE TRIGGER saas_charge_no_delete BEFORE DELETE ON "SaasCharge"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP TRIGGER IF EXISTS saas_billing_event_immutable ON "SaasBillingEvent";
CREATE TRIGGER saas_billing_event_immutable BEFORE UPDATE OR DELETE ON "SaasBillingEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP TRIGGER IF EXISTS saas_attempt_no_delete ON "SaasPaymentAttempt";
CREATE TRIGGER saas_attempt_no_delete BEFORE DELETE ON "SaasPaymentAttempt"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP TRIGGER IF EXISTS saas_webhook_event_no_delete ON "SaasWebhookEvent";
CREATE TRIGGER saas_webhook_event_no_delete BEFORE DELETE ON "SaasWebhookEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP TRIGGER IF EXISTS saas_reconciliation_no_delete ON "SaasReconciliationItem";
CREATE TRIGGER saas_reconciliation_no_delete BEFORE DELETE ON "SaasReconciliationItem"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
DROP FUNCTION IF EXISTS saas_ledger_reject_mutation();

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
COMMIT;
