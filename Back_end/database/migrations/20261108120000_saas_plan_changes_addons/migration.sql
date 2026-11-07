-- Feature-015.5 — mudança de plano (D21) e complementos (D26). Somente aditiva.
--
-- * Mudança de plano entre Plus e Premium (upgrade e downgrade) só vale no
--   próximo período: o CHECK do pacote agendado deixa de exigir "premium para
--   plus" e passa a exigir "diferente do vigente". Nada recalcula cobrança ou
--   direito do período já pago.
-- * `SaasSubscriptionChange`: registro append-only de quem pediu o quê, em que
--   versão, com que cotação e para qual período.
-- * `SaasSubscriptionAddon`: complemento contratado. Entra na cobrança do
--   próximo período e só vira `active` quando uma cobrança paga traz a linha
--   dele. Nada é apagado: remover encerra a linha.
-- * A guarda de INSERT da cobrança passa a aceitar linhas `addon.<chave>.<ciclo>`
--   com preço, compatibilidade e contratação conferidos contra o snapshot.
--   Sem linha de complemento, o comportamento é o da 015.2.
--
-- Pré-condição: as migrations até 20261107120000 aplicadas. Não há coluna
-- NOT NULL sobre linhas existentes nem CHECK novo que dependa de dados antigos
-- (o CHECK trocado é mais frouxo que o anterior), então o conteúdo das tabelas
-- não impede a aplicação.
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).

-- CreateEnum
CREATE TYPE "SaasChangeKind" AS ENUM ('plan_change', 'plan_change_cancel', 'addon_add', 'addon_remove');

-- CreateEnum
CREATE TYPE "SaasChangeStatus" AS ENUM ('scheduled', 'applied', 'cancelled', 'superseded');

-- CreateEnum
CREATE TYPE "SaasAddonStatus" AS ENUM ('scheduled', 'active', 'removal_scheduled', 'ended', 'cancelled');

-- CreateTable
CREATE TABLE "SaasSubscriptionChange" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "offerVersionId" TEXT NOT NULL,
    "kind" "SaasChangeKind" NOT NULL,
    "status" "SaasChangeStatus" NOT NULL DEFAULT 'scheduled',
    "fromPackage" "SaasPackageCode",
    "toPackage" "SaasPackageCode",
    "addonKey" TEXT,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "effectivePeriodStart" TIMESTAMP(3) NOT NULL,
    "consentQuoteHash" TEXT,
    "consentMeta" JSONB NOT NULL DEFAULT '{}',
    "idempotencyKey" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedChargeId" TEXT,
    "supersededById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasSubscriptionChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasSubscriptionAddon" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "offerVersionId" TEXT NOT NULL,
    "addonKey" TEXT NOT NULL,
    "status" "SaasAddonStatus" NOT NULL DEFAULT 'scheduled',
    "effectiveFromPeriodStart" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "changeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasSubscriptionAddon_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasSubscriptionChange_idempotencyKey_key" ON "SaasSubscriptionChange"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SaasSubscriptionChange_subscriptionId_status_idx" ON "SaasSubscriptionChange"("subscriptionId", "status");

-- CreateIndex
CREATE INDEX "SaasSubscriptionChange_subscriptionId_requestedAt_idx" ON "SaasSubscriptionChange"("subscriptionId", "requestedAt");

-- CreateIndex
CREATE INDEX "SaasSubscriptionAddon_subscriptionId_status_idx" ON "SaasSubscriptionAddon"("subscriptionId", "status");

-- CreateIndex
CREATE INDEX "SaasSubscriptionAddon_organizationId_productId_idx" ON "SaasSubscriptionAddon"("organizationId", "productId");

-- AddForeignKey
ALTER TABLE "SaasSubscriptionChange" ADD CONSTRAINT "SaasSubscriptionChange_subscriptionId_organizationId_fkey" FOREIGN KEY ("subscriptionId", "organizationId") REFERENCES "SaasSubscription"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasSubscriptionAddon" ADD CONSTRAINT "SaasSubscriptionAddon_subscriptionId_organizationId_fkey" FOREIGN KEY ("subscriptionId", "organizationId") REFERENCES "SaasSubscription"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- Pacote agendado: qualquer um diferente do vigente (upgrade ou downgrade).
ALTER TABLE "SaasSubscription" DROP CONSTRAINT "SaasSubscription_pending_is_downgrade";
ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_pending_differs"
  CHECK ("pendingPackageCode" IS NULL OR "pendingPackageCode" <> "packageCode");

-- ---------------------------------------------------------------------------
-- Registro de mudanças
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasSubscriptionChange"
  ADD CONSTRAINT "SaasSubscriptionChange_kind_shape"
  CHECK (
    (
      "kind" IN ('plan_change', 'plan_change_cancel')
      AND "fromPackage" IS NOT NULL AND "toPackage" IS NOT NULL
      AND "fromPackage" <> "toPackage" AND "addonKey" IS NULL
    ) OR (
      "kind" IN ('addon_add', 'addon_remove')
      AND "addonKey" IS NOT NULL
      AND "fromPackage" IS NULL AND "toPackage" IS NULL
    )
  );

-- Pedido que muda preço carrega o hash da cotação aceita.
ALTER TABLE "SaasSubscriptionChange"
  ADD CONSTRAINT "SaasSubscriptionChange_quote_hash"
  CHECK (
    ("consentQuoteHash" IS NULL OR "consentQuoteHash" ~ '^[0-9a-f]{64}$')
    AND ("kind" NOT IN ('plan_change', 'addon_add') OR "consentQuoteHash" IS NOT NULL)
  );

ALTER TABLE "SaasSubscriptionChange"
  ADD CONSTRAINT "SaasSubscriptionChange_resolved_matches"
  CHECK (("status" = 'scheduled') = ("resolvedAt" IS NULL));

ALTER TABLE "SaasSubscriptionChange"
  ADD CONSTRAINT "SaasSubscriptionChange_superseded_by"
  CHECK (("status" = 'superseded') = ("supersededById" IS NOT NULL));

ALTER TABLE "SaasSubscriptionChange"
  ADD CONSTRAINT "SaasSubscriptionChange_keys_not_blank"
  CHECK (length("requestedByUserId") > 0 AND length("idempotencyKey") > 0);

-- Um agendamento de plano por assinatura; um por (assinatura, complemento, tipo).
CREATE UNIQUE INDEX "SaasSubscriptionChange_one_scheduled_plan"
  ON "SaasSubscriptionChange" ("subscriptionId")
  WHERE "kind" = 'plan_change' AND "status" = 'scheduled';

CREATE UNIQUE INDEX "SaasSubscriptionChange_one_scheduled_addon"
  ON "SaasSubscriptionChange" ("subscriptionId", "addonKey", "kind")
  WHERE "addonKey" IS NOT NULL AND "status" = 'scheduled';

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

CREATE TRIGGER saas_change_insert_guard
  BEFORE INSERT ON "SaasSubscriptionChange"
  FOR EACH ROW EXECUTE FUNCTION saas_change_insert_guard();

CREATE OR REPLACE FUNCTION saas_change_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
    OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."fromPackage" IS DISTINCT FROM OLD."fromPackage"
    OR NEW."toPackage" IS DISTINCT FROM OLD."toPackage"
    OR NEW."addonKey" IS DISTINCT FROM OLD."addonKey"
    OR NEW."requestedByUserId" IS DISTINCT FROM OLD."requestedByUserId"
    OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt"
    OR NEW."effectivePeriodStart" IS DISTINCT FROM OLD."effectivePeriodStart"
    OR NEW."consentQuoteHash" IS DISTINCT FROM OLD."consentQuoteHash"
    OR NEW."consentMeta" IS DISTINCT FROM OLD."consentMeta"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_change_frozen' USING ERRCODE = '55000';
  END IF;
  -- Resolvido é final: o histórico só avança de scheduled.
  IF OLD."status" <> 'scheduled' THEN
    RAISE EXCEPTION 'saas_change_resolved_is_final' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_change_update_guard
  BEFORE UPDATE ON "SaasSubscriptionChange"
  FOR EACH ROW EXECUTE FUNCTION saas_change_update_guard();

CREATE TRIGGER saas_change_no_delete
  BEFORE DELETE ON "SaasSubscriptionChange"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_change_no_truncate
  BEFORE TRUNCATE ON "SaasSubscriptionChange"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

-- ---------------------------------------------------------------------------
-- Complemento contratado
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasSubscriptionAddon"
  ADD CONSTRAINT "SaasSubscriptionAddon_key_shape"
  CHECK ("addonKey" ~ '^[a-z][a-z0-9_]{1,59}$');

ALTER TABLE "SaasSubscriptionAddon"
  ADD CONSTRAINT "SaasSubscriptionAddon_dates_match_status"
  CHECK (
    ("status" IN ('scheduled', 'cancelled')
       AND "startedAt" IS NULL AND "endsAt" IS NULL)
    OR ("status" IN ('active', 'removal_scheduled')
       AND "startedAt" IS NOT NULL AND "endsAt" IS NULL)
    OR ("status" = 'ended'
       AND "startedAt" IS NOT NULL AND "endsAt" IS NOT NULL)
  );

-- Um complemento vivo por organização, produto e chave.
CREATE UNIQUE INDEX "SaasSubscriptionAddon_live_key"
  ON "SaasSubscriptionAddon" ("organizationId", "productId", "addonKey")
  WHERE "status" IN ('scheduled', 'active', 'removal_scheduled');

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
BEGIN
  IF NEW."status" <> 'scheduled' THEN
    RAISE EXCEPTION 'saas_addon_must_start_scheduled' USING ERRCODE = '23514';
  END IF;
  SELECT "status", "offerVersionId", "productId", "packageCode",
         "pendingPackageCode", "currentPeriodEnd", "billingCycle"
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
  -- Começa no próximo período; o vigente não muda (D26).
  IF NEW."effectiveFromPeriodStart" <> sub."currentPeriodEnd" THEN
    RAISE EXCEPTION 'saas_addon_period_mismatch' USING ERRCODE = '23514';
  END IF;
  SELECT "snapshot" INTO snap FROM "SaasOfferVersion" WHERE "id" = sub."offerVersionId";
  definition := snap #> ARRAY['pricing', 'addons', NEW."addonKey"];
  IF definition IS NULL THEN
    RAISE EXCEPTION 'saas_addon_unknown' USING ERRCODE = '23514';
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
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_addon_insert_guard
  BEFORE INSERT ON "SaasSubscriptionAddon"
  FOR EACH ROW EXECUTE FUNCTION saas_addon_insert_guard();

CREATE OR REPLACE FUNCTION saas_addon_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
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
    -- Direito só com cobrança paga que traz a linha do complemento no período.
    IF NEW."status" = 'active' AND NOT EXISTS (
      SELECT 1
      FROM "SaasCharge" c, jsonb_array_elements(c."lines") AS l
      WHERE c."subscriptionId" = NEW."subscriptionId"
        AND c."status" = 'paid'
        AND c."periodStart" = NEW."effectiveFromPeriodStart"
        AND (l ->> 'code') LIKE 'addon.' || NEW."addonKey" || '.%'
    ) THEN
      RAISE EXCEPTION 'saas_addon_unpaid' USING ERRCODE = '55000';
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

CREATE TRIGGER saas_addon_update_guard
  BEFORE UPDATE ON "SaasSubscriptionAddon"
  FOR EACH ROW EXECUTE FUNCTION saas_addon_update_guard();

CREATE TRIGGER saas_addon_no_delete
  BEFORE DELETE ON "SaasSubscriptionAddon"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_addon_no_truncate
  BEFORE TRUNCATE ON "SaasSubscriptionAddon"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

-- ---------------------------------------------------------------------------
-- Cobrança: pacote + linhas de complemento, tudo contra o snapshot congelado.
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
