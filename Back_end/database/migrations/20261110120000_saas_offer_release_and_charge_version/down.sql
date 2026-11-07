-- Reversão manual da Feature-015.6.1 (não é executada pelo `migrate deploy`).
-- Só em banco descartável ou com as liberações vazias. Restaura as guardas da
-- cobrança da 015.5, remove a liberação, a FK do complemento e as conferências
-- de A6, e apaga a coluna `SaasCharge.offerVersionId` (que é derivada da
-- assinatura; nenhum preço ou valor se perde). Depois, apagar a linha desta
-- migration em `_prisma_migrations`.
BEGIN;
DROP TRIGGER IF EXISTS saas_subscription_pending_coherence ON "SaasSubscription";
DROP TRIGGER IF EXISTS saas_change_pending_coherence ON "SaasSubscriptionChange";
DROP FUNCTION IF EXISTS saas_subscription_pending_coherence();
DROP FUNCTION IF EXISTS saas_change_pending_coherence();
ALTER TABLE "SaasSubscriptionAddon" DROP CONSTRAINT IF EXISTS "SaasSubscriptionAddon_changeId_fkey";
DROP INDEX IF EXISTS "SaasSubscriptionAddon_changeId_idx";
DROP TABLE IF EXISTS "SaasOfferRelease";
DROP FUNCTION IF EXISTS saas_offer_release_insert_guard();
DROP TYPE IF EXISTS "SaasOfferReleaseStatus";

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

  -- Ciclo é o da assinatura; pacote é o vigente ou o agendado.
  IF NEW."billingCycle" IS DISTINCT FROM sub."billingCycle"
    OR (NEW."packageCode" IS DISTINCT FROM sub."packageCode"
        AND NEW."packageCode" IS DISTINCT FROM sub."pendingPackageCode")
  THEN
    RAISE EXCEPTION 'saas_charge_package_mismatch'
      USING ERRCODE = '23514';
  END IF;

  SELECT "snapshot" INTO snap
  FROM "SaasOfferVersion"
  WHERE "id" = sub."offerVersionId";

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
      -- Preço do snapshot e compatibilidade com o pacote cobrado.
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
      -- E precisa estar contratado (agendado ou ativo) para a assinatura.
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

  -- O valor do pacote é exatamente o preço congelado na versão da oferta (D18).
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
ALTER TABLE "SaasCharge" DROP CONSTRAINT IF EXISTS "SaasCharge_offerVersionId_fkey";
ALTER TABLE "SaasCharge" DROP COLUMN IF EXISTS "offerVersionId";
COMMIT;
