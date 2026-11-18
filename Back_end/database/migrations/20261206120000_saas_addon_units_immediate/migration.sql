-- Feature-042.3 — unidades do mesmo complemento e ativação imediata.
--
-- 042.3a (unidades): o mesmo complemento pode ser contratado de 1 até
--   `maxUnits` vezes (definido no snapshot; ausente = 1). Cada unidade é uma
--   linha própria de `SaasSubscriptionAddon` com `unit` (1..10); o índice vivo
--   passa a ser por unidade. A linha da cobrança pode trazer `quantity`
--   (ausente = 1) e vale preço unitário × quantidade; ativação e cobertura
--   contam unidades (por CONTAGEM: número de unidade pode ter buraco).
-- 042.3b (imediata): só em extra marcado `immediate: true` na oferta (o Master
--   liga por extra; os demais seguem a renovação, D26).
--   `activation = 'immediate'` começa no período VIGENTE
--   (`effectiveFromPeriodStart = currentPeriodStart`) e só vira `active` com o
--   pedido avulso proporcional PAGO (`SaasServiceOrder.addonId`). A parte
--   recorrente segue a regra de sempre: entra na cobrança do próximo período.
--
-- Aditiva e compatível: linhas existentes ficam `unit = 1`, `activation =
-- 'renewal'`; cobranças gravadas sem `quantity` valem 1. As funções abaixo
-- são as versões vigentes (20261204 para `saas_charge_insert_guard`,
-- 20261110 para `saas_charge_update_guard`, 20261108 para as de complemento)
-- com só os trechos marcados "042.3" alterados.

ALTER TABLE "SaasSubscriptionAddon"
  ADD COLUMN "unit" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "activation" TEXT NOT NULL DEFAULT 'renewal';

ALTER TABLE "SaasSubscriptionAddon"
  ADD CONSTRAINT "SaasSubscriptionAddon_unit_range"
  CHECK ("unit" BETWEEN 1 AND 10);

ALTER TABLE "SaasSubscriptionAddon"
  ADD CONSTRAINT "SaasSubscriptionAddon_activation_kind"
  CHECK ("activation" IN ('renewal', 'immediate'));

-- Um complemento vivo por organização, produto, chave e UNIDADE.
DROP INDEX "SaasSubscriptionAddon_live_key";
CREATE UNIQUE INDEX "SaasSubscriptionAddon_live_key"
  ON "SaasSubscriptionAddon" ("organizationId", "productId", "addonKey", "unit")
  WHERE "status" IN ('scheduled', 'active', 'removal_scheduled');

-- "Uma contratação agendada por chave" virou "uma por unidade": cada unidade
-- tem a sua mudança. A unicidade passa a ser a do índice vivo por unidade
-- (acima) e o lock da assinatura, que serializa pedidos concorrentes.
DROP INDEX "SaasSubscriptionChange_one_scheduled_addon";

-- Pedido avulso da parte proporcional, ligado à unidade (um por unidade).
ALTER TABLE "SaasServiceOrder" ADD COLUMN "addonId" TEXT;
CREATE UNIQUE INDEX "SaasServiceOrder_addonId_key" ON "SaasServiceOrder"("addonId");
ALTER TABLE "SaasServiceOrder"
  ADD CONSTRAINT "SaasServiceOrder_addonId_fkey"
  FOREIGN KEY ("addonId") REFERENCES "SaasSubscriptionAddon"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- "Um pedido aberto por serviço" vale para serviços do catálogo; os pedidos
-- de unidade proporcional são um por unidade (índice acima).
DROP INDEX "SaasServiceOrder_open_key";
CREATE UNIQUE INDEX "SaasServiceOrder_open_key"
  ON "SaasServiceOrder"("organizationId", "productId", "serviceKey")
  WHERE "status" = 'open' AND "addonId" IS NULL;

-- ---------------------------------------------------------------------------
-- Complemento: inserção
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_addon_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sub record;
  snap jsonb;
  definition jsonb;
  effective_package text;
  price text;
  max_units int;
BEGIN
  IF NEW."status" <> 'scheduled' THEN
    RAISE EXCEPTION 'saas_addon_must_start_scheduled' USING ERRCODE = '23514';
  END IF;
  SELECT "status", "offerVersionId", "productId", "packageCode",
         "pendingPackageCode", "currentPeriodStart", "currentPeriodEnd",
         "billingCycle"
    INTO sub
  FROM "SaasSubscription" WHERE "id" = NEW."subscriptionId";
  -- Complemento pago exige assinatura paga e ativa; organização só Free não tem.
  IF sub."status" IS DISTINCT FROM 'active' OR sub."currentPeriodEnd" IS NULL THEN
    RAISE EXCEPTION 'saas_addon_needs_paid_subscription' USING ERRCODE = '23514';
  END IF;
  IF NEW."offerVersionId" <> sub."offerVersionId"
    OR NEW."productId" <> sub."productId"
  THEN
    RAISE EXCEPTION 'saas_version_mismatch' USING ERRCODE = '23514';
  END IF;
  SELECT "snapshot" INTO snap FROM "SaasOfferVersion" WHERE "id" = sub."offerVersionId";
  definition := snap #> ARRAY['pricing', 'addons', NEW."addonKey"];
  IF definition IS NULL THEN
    RAISE EXCEPTION 'saas_addon_unknown' USING ERRCODE = '23514';
  END IF;
  -- 042.3: a ativação imediata começa no período vigente (paga à parte, pelo
  -- pedido proporcional) e só existe em extra marcado `immediate` na oferta;
  -- a de renovação começa no próximo período (D26).
  IF NEW."activation" = 'immediate' THEN
    IF (definition -> 'immediate') IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'saas_addon_not_immediate' USING ERRCODE = '23514';
    END IF;
    IF sub."currentPeriodStart" IS NULL
      OR NEW."effectiveFromPeriodStart" <> sub."currentPeriodStart"
    THEN
      RAISE EXCEPTION 'saas_addon_period_mismatch' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."effectiveFromPeriodStart" <> sub."currentPeriodEnd" THEN
    RAISE EXCEPTION 'saas_addon_period_mismatch' USING ERRCODE = '23514';
  END IF;
  effective_package := COALESCE(sub."pendingPackageCode", sub."packageCode")::text;
  IF NOT ((definition -> 'packages') ? effective_package) THEN
    RAISE EXCEPTION 'saas_addon_incompatible' USING ERRCODE = '23514';
  END IF;
  price := definition ->> CASE sub."billingCycle"
    WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END;
  IF price IS NULL OR price !~ '^[0-9]+$' OR price::bigint <= 0 THEN
    RAISE EXCEPTION 'saas_addon_unpriced' USING ERRCODE = '23514';
  END IF;
  -- 042.3: unidade dentro do máximo do snapshot (ausente = 1).
  max_units := CASE
    WHEN (definition ->> 'maxUnits') ~ '^[0-9]+$'
      THEN (definition ->> 'maxUnits')::int
    ELSE 1
  END;
  IF NEW."unit" > max_units THEN
    RAISE EXCEPTION 'saas_addon_unit_limit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Complemento: atualização
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_addon_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  paid_quantity int;
  other_active int;
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
    OR NEW."addonKey" IS DISTINCT FROM OLD."addonKey"
    OR NEW."effectiveFromPeriodStart" IS DISTINCT FROM OLD."effectiveFromPeriodStart"
    OR NEW."changeId" IS DISTINCT FROM OLD."changeId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    -- 042.3
    OR NEW."unit" IS DISTINCT FROM OLD."unit"
    OR NEW."activation" IS DISTINCT FROM OLD."activation"
  THEN
    RAISE EXCEPTION 'saas_addon_frozen' USING ERRCODE = '55000';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'scheduled' AND NEW."status" IN ('active', 'cancelled'))
      OR (OLD."status" = 'active' AND NEW."status" IN ('removal_scheduled', 'ended'))
      OR (OLD."status" = 'removal_scheduled' AND NEW."status" = 'ended')
    ) THEN
      RAISE EXCEPTION 'saas_addon_transition: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
    IF NEW."status" = 'active' THEN
      IF NEW."activation" = 'immediate' THEN
        -- 042.3b: direito só com o pedido proporcional desta unidade PAGO.
        IF NOT EXISTS (
          SELECT 1 FROM "SaasServiceOrder" o
          WHERE o."addonId" = NEW."id"
            AND o."status" = 'paid'
        ) THEN
          RAISE EXCEPTION 'saas_addon_unpaid' USING ERRCODE = '55000';
        END IF;
      ELSE
        -- Direito só com cobrança paga do período que traz a linha do
        -- complemento, com quantidade que cubra as unidades ativas da chave
        -- mais esta (042.3a: por contagem, não pelo número da unidade).
        SELECT max(CASE
                     WHEN (l ->> 'quantity') ~ '^[0-9]+$'
                       THEN (l ->> 'quantity')::int
                     ELSE 1
                   END)
          INTO paid_quantity
        FROM "SaasCharge" c, jsonb_array_elements(c."lines") AS l
        WHERE c."subscriptionId" = NEW."subscriptionId"
          AND c."status" = 'paid'
          AND c."periodStart" = NEW."effectiveFromPeriodStart"
          AND (l ->> 'code') LIKE 'addon.' || NEW."addonKey" || '.%';
        SELECT count(*) INTO other_active
        FROM "SaasSubscriptionAddon" a2
        WHERE a2."subscriptionId" = NEW."subscriptionId"
          AND a2."addonKey" = NEW."addonKey"
          AND a2."status" = 'active'
          AND a2."id" <> NEW."id";
        IF paid_quantity IS NULL OR paid_quantity < other_active + 1 THEN
          RAISE EXCEPTION 'saas_addon_unpaid' USING ERRCODE = '55000';
        END IF;
      END IF;
    END IF;
  END IF;
  -- Início e fim, uma vez gravados, não mudam.
  IF OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt" THEN
    RAISE EXCEPTION 'saas_addon_frozen' USING ERRCODE = '55000';
  END IF;
  IF OLD."endsAt" IS NOT NULL AND NEW."endsAt" IS DISTINCT FROM OLD."endsAt" THEN
    RAISE EXCEPTION 'saas_addon_frozen' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Cobrança: inserção (base: 20261204, cupons e crédito)
-- ---------------------------------------------------------------------------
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
  -- 042.3
  line_quantity int;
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
      -- 042.3a: quantidade opcional (ausente = 1), inteira de 1 a 10.
      IF line ? 'quantity' THEN
        IF jsonb_typeof(line -> 'quantity') <> 'number'
          OR (line ->> 'quantity') !~ '^[0-9]+$'
          OR (line ->> 'quantity')::int NOT BETWEEN 1 AND 10
        THEN
          RAISE EXCEPTION 'saas_charge_lines_invalid'
            USING ERRCODE = '23514';
        END IF;
        line_quantity := (line ->> 'quantity')::int;
      ELSE
        line_quantity := 1;
      END IF;
      price := definition ->> CASE addon_cycle
        WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END;
      IF price IS NULL OR price !~ '^[0-9]+$'
        OR price::bigint * line_quantity <> line_amount
      THEN
        RAISE EXCEPTION 'saas_charge_addon_price_mismatch'
          USING ERRCODE = '23514';
      END IF;
      IF NOT ((definition -> 'packages') ? NEW."packageCode"::text) THEN
        RAISE EXCEPTION 'saas_charge_addon_incompatible'
          USING ERRCODE = '23514';
      END IF;
      -- 042.3a: cada unidade cobrada precisa estar contratada.
      IF (
        SELECT count(*) FROM "SaasSubscriptionAddon"
        WHERE "subscriptionId" = NEW."subscriptionId"
          AND "addonKey" = addon_key
          AND "status" IN ('scheduled', 'active')
      ) < line_quantity THEN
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

-- ---------------------------------------------------------------------------
-- Cobrança: atualização (base: 20261110)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_charge_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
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
      -- Complemento ativo só segue valendo se esta cobrança paga a linha dele,
      -- com quantidade para todas as unidades ativas da chave (042.3a).
      IF EXISTS (
        SELECT 1
        FROM (
          SELECT a."addonKey", count(*) AS units
          FROM "SaasSubscriptionAddon" a
          WHERE a."subscriptionId" = NEW."subscriptionId"
            AND a."status" = 'active'
          GROUP BY a."addonKey"
        ) live
        WHERE live.units > COALESCE((
          SELECT max(CASE
                       WHEN (l ->> 'quantity') ~ '^[0-9]+$'
                         THEN (l ->> 'quantity')::int
                       ELSE 1
                     END)
          FROM jsonb_array_elements(NEW."lines") AS l
          WHERE (l ->> 'code') LIKE 'addon.' || live."addonKey" || '.%'
        ), 0)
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
