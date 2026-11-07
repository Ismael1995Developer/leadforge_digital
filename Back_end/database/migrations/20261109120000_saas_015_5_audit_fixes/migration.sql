-- Feature-015.5 — correções da auditoria (A1–A5). Aditiva, sem dados.
--
-- A1  Renovação que não pôde ser cobrada vira pendência de conciliação
--     (`renewal_charge_failed`), em vez de falha muda no job.
-- A5  Cobrança só vira `paid` se cada complemento ativo da assinatura tem a
--     linha correspondente nela (`saas_charge_addon_coverage`). A aplicação
--     encerra com trilha o complemento sem cobertura ANTES de pagar
--     (`addon_not_covered`); o banco recusa quem tentar por SQL direto.
-- A4  O cancelamento de um complemento ainda agendado passa a ser gravado como
--     `addon_remove` já resolvido (`applied`), com a chave de idempotência.
--
-- Pré-condição: as migrations até 20261108120000 aplicadas. Não há coluna nova
-- nem CHECK sobre linhas existentes. Se já houver complemento ativo cuja
-- cobrança paga não traz a linha (só possível por SQL direto), o histórico fica
-- como está; a regra vale para os próximos pagamentos.
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).

-- AlterEnum
ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'renewal_charge_failed';
ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'addon_not_covered';

-- Registro de mudança: o cancelamento de plano e o de complemento agendado
-- nascem resolvidos; as demais mudanças nascem agendadas.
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
  IF NEW."kind" = 'plan_change_cancel' THEN
    IF NEW."status" <> 'applied' THEN
      RAISE EXCEPTION 'saas_change_must_start_scheduled' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."kind" = 'addon_remove' THEN
    -- Remover um ativo fica agendado; cancelar um ainda agendado já nasce resolvido.
    IF NEW."status" NOT IN ('scheduled', 'applied') THEN
      RAISE EXCEPTION 'saas_change_must_start_scheduled' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."status" <> 'scheduled' THEN
    RAISE EXCEPTION 'saas_change_must_start_scheduled' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Cobrança: matriz de status, evidência de pagamento e cobertura dos complementos.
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
    IF NEW."status" = 'paid' THEN
      -- Pago só com uma tentativa aprovada, do mesmo valor, já com identificador
      -- do provedor. O banco não prova o provedor, mas recusa pagamento sem rastro.
      IF NOT EXISTS (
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
      -- Complemento ativo só segue valendo se esta cobrança paga a linha dele.
      IF EXISTS (
        SELECT 1 FROM "SaasSubscriptionAddon" a
        WHERE a."subscriptionId" = NEW."subscriptionId"
          AND a."status" = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(NEW."lines") AS l
            WHERE (l ->> 'code') LIKE 'addon.' || a."addonKey" || '.%'
          )
      ) THEN
        RAISE EXCEPTION 'saas_charge_addon_coverage'
          USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  IF OLD."paidAt" IS NOT NULL AND NEW."paidAt" IS DISTINCT FROM OLD."paidAt" THEN
    RAISE EXCEPTION 'saas_charge_frozen'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
