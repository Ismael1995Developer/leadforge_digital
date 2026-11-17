-- Feature-038.3: promoções na cobrança.
-- - SaasCouponRedemption: o cupom usado por uma assinatura (um por cupom e
--   assinatura), com os ciclos já consumidos.
-- - saas_charge_insert_guard: aceita linhas NEGATIVAS `discount.<resgate>` e
--   `credit.<lançamento>` (no máximo uma de cada, cada uma ligada a um registro
--   que existe), confere que preço-base + complementos - abatimentos = total e
--   impõe o piso de R$ 1,00. Tudo o mais da função é o da versão anterior.
-- Aditiva: nenhuma linha existente muda.

CREATE TABLE "SaasCouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "cyclesUsed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasCouponRedemption_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasCouponRedemption_cycles_not_negative" CHECK ("cyclesUsed" >= 0)
);

CREATE UNIQUE INDEX "SaasCouponRedemption_couponId_subscriptionId_key" ON "SaasCouponRedemption"("couponId", "subscriptionId");
CREATE INDEX "SaasCouponRedemption_subscriptionId_idx" ON "SaasCouponRedemption"("subscriptionId");
CREATE INDEX "SaasCouponRedemption_organizationId_idx" ON "SaasCouponRedemption"("organizationId");

ALTER TABLE "SaasCouponRedemption" ADD CONSTRAINT "SaasCouponRedemption_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "SaasCoupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasCouponRedemption" ADD CONSTRAINT "SaasCouponRedemption_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
  transition_id text;
  adj_total bigint := 0;
  discount_lines int := 0;
  credit_lines int := 0;
  adj_ref text;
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

  -- A versão da cobrança é a da assinatura. A única exceção (Feature-015.6.3)
  -- é a renovação do período em que uma transição AGENDADA entra em vigor:
  -- mesma assinatura, origem = versão da assinatura, destino = versão da
  -- cobrança, período = o da vigência, assinatura ativa e cobrança ainda sem
  -- transição associada. Nada vem de parâmetro de sessão.
  SELECT t."id" INTO transition_id
  FROM "SaasVersionTransition" t
  WHERE t."subscriptionId" = NEW."subscriptionId"
    AND t."status" = 'scheduled'
    AND t."chargeId" IS NULL
    AND t."effectiveAt" = NEW."periodStart";
  IF NEW."offerVersionId" IS DISTINCT FROM sub."offerVersionId" THEN
    IF transition_id IS NULL
      OR sub."status" <> 'active'
      OR NOT EXISTS (
        SELECT 1 FROM "SaasVersionTransition" t
        WHERE t."id" = transition_id
          AND t."fromVersionId" = sub."offerVersionId"
          AND t."toVersionId" = NEW."offerVersionId"
      )
    THEN
      RAISE EXCEPTION 'saas_charge_version_mismatch'
        USING ERRCODE = '23514';
    END IF;
  ELSIF transition_id IS NOT NULL THEN
    -- Há transição para este período: a cobrança na versão antiga só vale
    -- depois de a transição ser encerrada com motivo.
    RAISE EXCEPTION 'saas_charge_transition_pending'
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
      OR (line ->> 'amountCents') !~ '^-?[0-9]+$'
      OR (line ->> 'amountCents')::bigint = 0
    THEN
      RAISE EXCEPTION 'saas_charge_lines_invalid'
        USING ERRCODE = '23514';
    END IF;
    line_amount := (line ->> 'amountCents')::bigint;
    line_code := line ->> 'code';
    -- Feature-038.3: abatimentos. Só linhas `discount.<id>` e `credit.<id>`
    -- podem ser negativas, no máximo uma de cada, e cada uma aponta para um
    -- registro que existe (resgate do cupom ou lançamento do razão de crédito).
    IF line_amount < 0 THEN
      IF line_code !~ '^(discount|credit)\.[A-Za-z0-9_-]{8,60}$' THEN
        RAISE EXCEPTION 'saas_charge_lines_invalid'
          USING ERRCODE = '23514';
      END IF;
      adj_ref := split_part(line_code, '.', 2);
      IF line_code LIKE 'discount.%' THEN
        discount_lines := discount_lines + 1;
        IF discount_lines > 1 OR NOT EXISTS (
          SELECT 1 FROM "SaasCouponRedemption" r
          WHERE r."id" = adj_ref
            AND r."subscriptionId" = NEW."subscriptionId"
        ) THEN
          RAISE EXCEPTION 'saas_charge_adjustment_invalid'
            USING ERRCODE = '23514';
        END IF;
      ELSE
        credit_lines := credit_lines + 1;
        IF credit_lines > 1 OR NOT EXISTS (
          SELECT 1
          FROM "SaasCreditLedgerEntry" e
          JOIN "SaasCreditWallet" w ON w."id" = e."walletId"
          WHERE e."id" = adj_ref
            AND e."kind" = 'charge_applied'
            AND e."refType" = 'charge'
            AND e."refId" = NEW."id"
            AND e."amountCents" = line_amount
            AND w."organizationId" = NEW."organizationId"
        ) THEN
          RAISE EXCEPTION 'saas_charge_adjustment_invalid'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      adj_total := adj_total + line_amount;
      total := total + line_amount;
      CONTINUE;
    END IF;
    total := total + line_amount;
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
  -- Desconto + crédito nunca levam a cobrança abaixo do piso (R$ 1,00).
  IF adj_total < 0 AND NEW."amountCents" < 100 THEN
    RAISE EXCEPTION 'saas_charge_below_floor'
      USING ERRCODE = '23514';
  END IF;

  expected := snap #>> ARRAY[
    'pricing', 'packages', NEW."packageCode"::text,
    CASE NEW."billingCycle" WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END
  ];
  IF expected IS NULL OR expected !~ '^[0-9]+$'
    OR expected::bigint <> NEW."amountCents" - addon_total - adj_total
  THEN
    RAISE EXCEPTION 'saas_charge_price_mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
