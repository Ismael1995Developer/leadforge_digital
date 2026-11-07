-- Reversão manual das correções da auditoria da Feature-015.5 (não é executada
-- pelo `migrate deploy`). Restaura as guardas da 015.5 e da auditoria anterior.
-- Os dois valores novos de "SaasReconciliationKind" não podem ser removidos de um
-- enum no PostgreSQL: ficam, sem efeito. Depois, apagar a linha desta migration
-- em `_prisma_migrations`.
BEGIN;
CREATE OR REPLACE FUNCTION saas_change_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sub record;
BEGIN
  SELECT "status", "offerVersionId", "packageCode", "currentPeriodEnd" INTO sub
  FROM "SaasSubscription" WHERE "id" = NEW."subscriptionId";
  -- Só assinatura paga e ativa muda de plano ou de complemento.
  IF sub."status" IS DISTINCT FROM 'active' OR sub."currentPeriodEnd" IS NULL THEN
    RAISE EXCEPTION 'saas_change_needs_active_subscription'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."offerVersionId" <> sub."offerVersionId" THEN
    RAISE EXCEPTION 'saas_version_mismatch' USING ERRCODE = '23514';
  END IF;
  -- Vale para o próximo período, nunca para o vigente (D21, D26).
  IF NEW."effectivePeriodStart" <> sub."currentPeriodEnd" THEN
    RAISE EXCEPTION 'saas_change_period_mismatch' USING ERRCODE = '23514';
  END IF;
  IF NEW."kind" IN ('plan_change', 'plan_change_cancel')
    AND NEW."fromPackage" <> sub."packageCode"
  THEN
    RAISE EXCEPTION 'saas_change_from_mismatch' USING ERRCODE = '23514';
  END IF;
  -- Só o cancelamento do agendamento nasce já resolvido.
  IF NEW."kind" = 'plan_change_cancel' THEN
    IF NEW."status" <> 'applied' THEN
      RAISE EXCEPTION 'saas_change_must_start_scheduled' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."status" <> 'scheduled' THEN
    RAISE EXCEPTION 'saas_change_must_start_scheduled' USING ERRCODE = '23514';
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
COMMIT;
