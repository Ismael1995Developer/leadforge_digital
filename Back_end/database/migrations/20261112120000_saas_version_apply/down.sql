-- Reversão manual da Feature-015.6.3 (não é executada pelo `migrate deploy`).
-- Só em banco descartável, sem transição `applied` nem cobrança de destino
-- associada. Restaura os guards da 015.6.2. Os valores novos do enum
-- `SaasReconciliationKind` não são removidos (o Postgres não remove valor de
-- enum); ficam sem uso. Depois, apagar a linha desta migration em
-- `_prisma_migrations`.
BEGIN;
DROP TRIGGER IF EXISTS saas_subscription_version_coherence ON "SaasSubscription";
DROP TRIGGER IF EXISTS saas_binding_version_coherence ON "SaasOrganizationProduct";
DROP FUNCTION IF EXISTS saas_version_coherence();
DROP TRIGGER IF EXISTS saas_organization_product_update_guard ON "SaasOrganizationProduct";
DROP TRIGGER IF EXISTS saas_organization_product_no_delete ON "SaasOrganizationProduct";
DROP FUNCTION IF EXISTS saas_organization_product_update_guard();
CREATE TRIGGER saas_organization_product_immutable
  BEFORE UPDATE OR DELETE ON "SaasOrganizationProduct"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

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

CREATE OR REPLACE FUNCTION saas_charge_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  line jsonb;
  total bigint := 0;
  addon_total bigint := 0;
  line_amount bigint;
  line_code text;
  addon_key text;
  addon_cycle text;
  addon_codes text[] := '{}';
  definition jsonb;
  price text;
  sub record;
  snap jsonb;
  expected text;
BEGIN
  IF jsonb_typeof(NEW."lines") <> 'array' OR jsonb_array_length(NEW."lines") = 0 THEN
    RAISE EXCEPTION 'saas_charge_lines_invalid'
      USING ERRCODE = '23514';
  END IF;
  -- Cobrança nasce aberta e só em assinatura que ainda pode ser cobrada.
  IF NEW."status" <> 'open' THEN
    RAISE EXCEPTION 'saas_charge_must_start_open'
      USING ERRCODE = '23514';
  END IF;

  SELECT "status", "billingCycle", "packageCode", "pendingPackageCode", "offerVersionId"
    INTO sub
  FROM "SaasSubscription"
  WHERE "id" = NEW."subscriptionId";
  IF sub."status" IN ('ended', 'refunded', 'abandoned') THEN
    RAISE EXCEPTION 'saas_charge_subscription_terminal'
      USING ERRCODE = '23514';
  END IF;

  -- A versão da cobrança é a da assinatura (troca de versão só em etapa futura).
  IF NEW."offerVersionId" IS DISTINCT FROM sub."offerVersionId" THEN
    RAISE EXCEPTION 'saas_charge_version_mismatch'
      USING ERRCODE = '23514';
  END IF;

  -- Ciclo é o da assinatura; pacote é o vigente ou o agendado.
  IF NEW."billingCycle" IS DISTINCT FROM sub."billingCycle"
    OR (NEW."packageCode" IS DISTINCT FROM sub."packageCode"
        AND NEW."packageCode" IS DISTINCT FROM sub."pendingPackageCode")
  THEN
    RAISE EXCEPTION 'saas_charge_package_mismatch'
      USING ERRCODE = '23514';
  END IF;

  -- O preço sai do snapshot da versão registrada na cobrança.
  SELECT "snapshot" INTO snap
  FROM "SaasOfferVersion"
  WHERE "id" = NEW."offerVersionId";

  FOR line IN SELECT * FROM jsonb_array_elements(NEW."lines") LOOP
    IF jsonb_typeof(line) <> 'object'
      OR jsonb_typeof(line -> 'amountCents') <> 'number'
      OR (line ->> 'amountCents') !~ '^[0-9]+$'
      OR (line ->> 'amountCents')::bigint <= 0
    THEN
      RAISE EXCEPTION 'saas_charge_lines_invalid'
        USING ERRCODE = '23514';
    END IF;
    line_amount := (line ->> 'amountCents')::bigint;
    total := total + line_amount;
    line_code := line ->> 'code';
    IF line_code LIKE 'addon.%' THEN
      IF line_code !~ '^addon\.[a-z][a-z0-9_]{1,59}\.(monthly|yearly)$'
        OR line_code = ANY (addon_codes)
      THEN
        RAISE EXCEPTION 'saas_charge_lines_invalid'
          USING ERRCODE = '23514';
      END IF;
      addon_codes := addon_codes || line_code;
      addon_total := addon_total + line_amount;
      addon_key := split_part(line_code, '.', 2);
      addon_cycle := split_part(line_code, '.', 3);
      definition := snap #> ARRAY['pricing', 'addons', addon_key];
      IF addon_cycle <> NEW."billingCycle"::text OR definition IS NULL THEN
        RAISE EXCEPTION 'saas_charge_addon_invalid'
          USING ERRCODE = '23514';
      END IF;
      price := definition ->> CASE addon_cycle
        WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END;
      IF price IS NULL OR price !~ '^[0-9]+$' OR price::bigint <> line_amount THEN
        RAISE EXCEPTION 'saas_charge_addon_price_mismatch'
          USING ERRCODE = '23514';
      END IF;
      IF NOT ((definition -> 'packages') ? NEW."packageCode"::text) THEN
        RAISE EXCEPTION 'saas_charge_addon_incompatible'
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM "SaasSubscriptionAddon"
        WHERE "subscriptionId" = NEW."subscriptionId"
          AND "addonKey" = addon_key
          AND "status" IN ('scheduled', 'active')
      ) THEN
        RAISE EXCEPTION 'saas_charge_addon_not_contracted'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;
  IF total <> NEW."amountCents" THEN
    RAISE EXCEPTION 'saas_charge_total_mismatch'
      USING ERRCODE = '23514';
  END IF;

  expected := snap #>> ARRAY[
    'pricing', 'packages', NEW."packageCode"::text,
    CASE NEW."billingCycle" WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END
  ];
  IF expected IS NULL OR expected !~ '^[0-9]+$'
    OR expected::bigint <> NEW."amountCents" - addon_total
  THEN
    RAISE EXCEPTION 'saas_charge_price_mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION saas_version_transition_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."fromVersionId" IS DISTINCT FROM OLD."fromVersionId"
    OR NEW."toVersionId" IS DISTINCT FROM OLD."toVersionId"
    OR NEW."effectiveKind" IS DISTINCT FROM OLD."effectiveKind"
    OR NEW."effectiveAt" IS DISTINCT FROM OLD."effectiveAt"
    OR NEW."plan" IS DISTINCT FROM OLD."plan"
    OR NEW."quoteHash" IS DISTINCT FROM OLD."quoteHash"
    OR NEW."requiresConsent" IS DISTINCT FROM OLD."requiresConsent"
    OR NEW."proposalExpiresAt" IS DISTINCT FROM OLD."proposalExpiresAt"
    OR NEW."actorUserId" IS DISTINCT FROM OLD."actorUserId"
    OR NEW."reason" IS DISTINCT FROM OLD."reason"
    OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_transition_frozen' USING ERRCODE = '55000';
  END IF;

  IF OLD."status" IN ('cancelled', 'applied', 'expired') THEN
    RAISE EXCEPTION 'saas_transition_final' USING ERRCODE = '55000';
  END IF;

  -- A troca efetiva de versão é da 015.6.3: por enquanto ninguém aplica.
  IF NEW."status" = 'applied' THEN
    RAISE EXCEPTION 'saas_transition_apply_not_available' USING ERRCODE = '55000';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'proposed' AND NEW."status" IN ('scheduled', 'cancelled', 'expired'))
      OR (OLD."status" = 'scheduled' AND NEW."status" = 'cancelled')
    ) THEN
      RAISE EXCEPTION 'saas_transition_status: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
  END IF;

  -- Só proposta sem aceite vence, e só depois do prazo dela (auditável: o
  -- instante e o motivo ficam na própria linha; liberam o índice de transição viva).
  IF NEW."status" = 'expired' AND (
    OLD."proposalExpiresAt" IS NULL
    OR NEW."expiredAt" IS NULL
    OR NEW."expiredAt" < OLD."proposalExpiresAt"
  ) THEN
    RAISE EXCEPTION 'saas_transition_not_expirable' USING ERRCODE = '55000';
  END IF;
  IF (NEW."expiredAt" IS DISTINCT FROM OLD."expiredAt"
      OR NEW."expireReason" IS DISTINCT FROM OLD."expireReason")
    AND NEW."status" <> 'expired'
  THEN
    RAISE EXCEPTION 'saas_transition_frozen' USING ERRCODE = '55000';
  END IF;

  -- Consentimento só é gravado ao aceitar a proposta; cancelamento, ao cancelar.
  IF (NEW."consentAt" IS DISTINCT FROM OLD."consentAt"
      OR NEW."consentUserId" IS DISTINCT FROM OLD."consentUserId"
      OR NEW."consentQuoteHash" IS DISTINCT FROM OLD."consentQuoteHash"
      OR NEW."consentMeta" IS DISTINCT FROM OLD."consentMeta")
    AND NOT (OLD."status" = 'proposed' AND NEW."status" = 'scheduled')
  THEN
    RAISE EXCEPTION 'saas_transition_frozen' USING ERRCODE = '55000';
  END IF;
  IF (NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
      OR NEW."cancelledByUserId" IS DISTINCT FROM OLD."cancelledByUserId"
      OR NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason"
      OR NEW."cancelKey" IS DISTINCT FROM OLD."cancelKey")
    AND NEW."status" <> 'cancelled'
  THEN
    RAISE EXCEPTION 'saas_transition_frozen' USING ERRCODE = '55000';
  END IF;

  -- Quem cancela é uma pessoa Master com 2FA, como quem agenda.
  IF NEW."status" = 'cancelled' AND NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE "id" = NEW."cancelledByUserId"
      AND "isMasterAdmin" = true
      AND "active" = true
      AND "twoFactorEnabled" = true
      AND "kind"::text = 'HUMAN'
  ) THEN
    RAISE EXCEPTION 'saas_transition_actor_not_authorized' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "SaasVersionTransition" DROP CONSTRAINT IF EXISTS "SaasVersionTransition_charge_shape";
ALTER TABLE "SaasVersionTransition" DROP CONSTRAINT IF EXISTS "SaasVersionTransition_status_shape";
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_status_shape"
  CHECK (
    ("status" = 'proposed' AND "requiresConsent" AND "consentAt" IS NULL)
    OR ("status" = 'scheduled'
        AND (NOT "requiresConsent" OR ("consentAt" IS NOT NULL AND "consentQuoteHash" = "quoteHash")))
    OR ("status" = 'cancelled' AND "cancelledAt" IS NOT NULL
        AND "cancelledByUserId" IS NOT NULL AND length(btrim("cancelReason")) >= 10)
    OR ("status" = 'applied' AND "appliedAt" IS NOT NULL)
    OR ("status" = 'expired' AND "requiresConsent" AND "consentAt" IS NULL
        AND "expiredAt" IS NOT NULL AND length(btrim("expireReason")) >= 5)
  );
DROP INDEX IF EXISTS "SaasVersionTransition_chargeId_key";
ALTER TABLE "SaasVersionTransition" DROP CONSTRAINT IF EXISTS "SaasVersionTransition_chargeId_fkey";
ALTER TABLE "SaasVersionTransition" DROP COLUMN IF EXISTS "chargeId";
ALTER TABLE "SaasVersionTransition" DROP COLUMN IF EXISTS "issuedAt";
COMMIT;
