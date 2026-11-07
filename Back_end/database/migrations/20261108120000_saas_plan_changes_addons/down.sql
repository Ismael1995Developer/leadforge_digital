-- Reversão manual da Feature-015.5 (não é executada pelo `migrate deploy`).
-- Só em banco descartável ou com as tabelas novas vazias e sem pacote agendado
-- para upgrade (a restrição antiga só aceita premium para plus). Restaura a
-- guarda de INSERT da cobrança da 015.2 e remove o que esta migration criou.
-- Depois, apagar a linha desta migration em `_prisma_migrations`.
BEGIN;
DROP TABLE IF EXISTS "SaasSubscriptionAddon";
DROP TABLE IF EXISTS "SaasSubscriptionChange";
DROP FUNCTION IF EXISTS saas_addon_insert_guard();
DROP FUNCTION IF EXISTS saas_addon_update_guard();
DROP FUNCTION IF EXISTS saas_change_insert_guard();
DROP FUNCTION IF EXISTS saas_change_update_guard();
DROP TYPE IF EXISTS "SaasAddonStatus";
DROP TYPE IF EXISTS "SaasChangeStatus";
DROP TYPE IF EXISTS "SaasChangeKind";

ALTER TABLE "SaasSubscription" DROP CONSTRAINT IF EXISTS "SaasSubscription_pending_differs";
ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_pending_is_downgrade"
  CHECK (
    "pendingPackageCode" IS NULL
    OR ("packageCode" = 'premium' AND "pendingPackageCode" = 'plus')
  );

CREATE OR REPLACE FUNCTION saas_charge_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  line jsonb;
  total bigint := 0;
  sub record;
  snap jsonb;
  expected text;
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

  SELECT "status", "billingCycle", "packageCode", "pendingPackageCode", "offerVersionId"
    INTO sub
  FROM "SaasSubscription"
  WHERE "id" = NEW."subscriptionId";
  IF sub."status" IN ('ended', 'refunded', 'abandoned') THEN
    RAISE EXCEPTION 'saas_charge_subscription_terminal'
      USING ERRCODE = '23514';
  END IF;

  -- Ciclo é o da assinatura; pacote é o vigente ou o downgrade agendado.
  IF NEW."billingCycle" IS DISTINCT FROM sub."billingCycle"
    OR (NEW."packageCode" IS DISTINCT FROM sub."packageCode"
        AND NEW."packageCode" IS DISTINCT FROM sub."pendingPackageCode")
  THEN
    RAISE EXCEPTION 'saas_charge_package_mismatch'
      USING ERRCODE = '23514';
  END IF;

  -- O valor é exatamente o preço congelado na versão da oferta (D18).
  SELECT "snapshot" INTO snap
  FROM "SaasOfferVersion"
  WHERE "id" = sub."offerVersionId";
  expected := snap #>> ARRAY[
    'pricing', 'packages', NEW."packageCode"::text,
    CASE NEW."billingCycle" WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END
  ];
  IF expected IS NULL OR expected !~ '^[0-9]+$'
    OR expected::bigint <> NEW."amountCents"
  THEN
    RAISE EXCEPTION 'saas_charge_price_mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
