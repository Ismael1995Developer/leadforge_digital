-- Feature-015.6.1 — fundação do versionamento de oferta. Aditiva; nenhuma troca
-- de versão acontece nesta etapa.
--
-- * `SaasOfferRelease`: liberar uma versão para o cadastro é um ato à parte de
--   publicá-la. Só inserção; vale a linha de maior `seq` por produto e canal.
--   O banco confere o autor (Master humano, ativo, com 2FA) e que a versão está
--   publicada e sem preço comercial aprovado (`pricing.stage` ausente ou
--   `internal_test`).
-- * `SaasCharge.offerVersionId`: cada cobrança diz de qual versão veio o preço.
--   Migração em etapas: coluna opcional, backfill a partir da assinatura,
--   validação e só então NOT NULL.
-- * A6: FK de `SaasSubscriptionAddon.changeId` e coerência, conferida no commit,
--   entre `pendingPackageCode` e a mudança de plano agendada.
--
-- Pré-condições (a migration falha alto, sem alterar dados além do backfill, se
-- não valerem):
--   * as migrations até 20261109120000 aplicadas;
--   * toda cobrança existente tem assinatura (garantido pela FK), então o
--     backfill é total;
--   * todo complemento existente aponta para um registro de mudança real (FK
--     nova). Complemento criado por SQL direto com `changeId` inventado
--     precisa ser corrigido antes.
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).

-- CreateEnum
CREATE TYPE "SaasOfferReleaseStatus" AS ENUM ('released', 'withdrawn');

-- ---------------------------------------------------------------------------
-- 1) Versão na cobrança, em etapas
-- ---------------------------------------------------------------------------
ALTER TABLE "SaasCharge" ADD COLUMN "offerVersionId" TEXT;

-- Backfill: a versão da cobrança é a da assinatura (ainda não há troca de versão).
UPDATE "SaasCharge" c
SET "offerVersionId" = s."offerVersionId"
FROM "SaasSubscription" s
WHERE s."id" = c."subscriptionId" AND c."offerVersionId" IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SaasCharge" WHERE "offerVersionId" IS NULL) THEN
    RAISE EXCEPTION 'saas_charge_backfill_incomplete'
      USING ERRCODE = '23502';
  END IF;
END $$;

ALTER TABLE "SaasCharge" ALTER COLUMN "offerVersionId" SET NOT NULL;

ALTER TABLE "SaasCharge" ADD CONSTRAINT "SaasCharge_offerVersionId_fkey" FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2) Liberação de versão
-- ---------------------------------------------------------------------------
CREATE TABLE "SaasOfferRelease" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "productId" TEXT NOT NULL,
    "offerVersionId" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'signup_default',
    "status" "SaasOfferReleaseStatus" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasOfferRelease_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasOfferRelease_seq_key" ON "SaasOfferRelease"("seq");
CREATE INDEX "SaasOfferRelease_productId_channel_seq_idx" ON "SaasOfferRelease"("productId", "channel", "seq");

ALTER TABLE "SaasOfferRelease" ADD CONSTRAINT "SaasOfferRelease_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasOfferRelease" ADD CONSTRAINT "SaasOfferRelease_offerVersionId_fkey" FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 3) A6: complemento aponta para o registro de mudança real
-- ---------------------------------------------------------------------------
CREATE INDEX "SaasSubscriptionAddon_changeId_idx" ON "SaasSubscriptionAddon"("changeId");
ALTER TABLE "SaasSubscriptionAddon" ADD CONSTRAINT "SaasSubscriptionAddon_changeId_fkey" FOREIGN KEY ("changeId") REFERENCES "SaasSubscriptionChange"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- Liberação: um canal conhecido, motivo escrito, só inserção.
ALTER TABLE "SaasOfferRelease"
  ADD CONSTRAINT "SaasOfferRelease_channel_known" CHECK ("channel" = 'signup_default');
ALTER TABLE "SaasOfferRelease"
  ADD CONSTRAINT "SaasOfferRelease_reason_len" CHECK (length(btrim("reason")) >= 10);
ALTER TABLE "SaasOfferRelease"
  ADD CONSTRAINT "SaasOfferRelease_actor_not_blank" CHECK (length("actorUserId") > 0);

CREATE OR REPLACE FUNCTION saas_offer_release_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version record;
  stage text;
BEGIN
  -- O autor é uma pessoa (não agente de IA), ativa, Master admin e com 2FA.
  IF NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE "id" = NEW."actorUserId"
      AND "isMasterAdmin" = true
      AND "active" = true
      AND "twoFactorEnabled" = true
      AND "kind"::text = 'HUMAN'
  ) THEN
    RAISE EXCEPTION 'saas_release_actor_not_authorized'
      USING ERRCODE = '42501';
  END IF;

  SELECT "limitsApproved", "publishedAt", "snapshot" INTO version
  FROM "SaasOfferVersion"
  WHERE "id" = NEW."offerVersionId" AND "productId" = NEW."productId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'saas_release_version_mismatch' USING ERRCODE = '23514';
  END IF;

  IF NEW."status" = 'released' THEN
    IF version."limitsApproved" IS NOT TRUE OR version."publishedAt" IS NULL THEN
      RAISE EXCEPTION 'saas_release_version_not_published' USING ERRCODE = '23514';
    END IF;
    -- Preço comercial aprovado não se libera neste ciclo (D6 pendente).
    stage := version."snapshot" #>> ARRAY['pricing', 'stage'];
    IF stage IS NOT NULL AND stage <> 'internal_test' THEN
      RAISE EXCEPTION 'saas_release_stage_not_allowed' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_offer_release_insert_guard
  BEFORE INSERT ON "SaasOfferRelease"
  FOR EACH ROW EXECUTE FUNCTION saas_offer_release_insert_guard();

CREATE TRIGGER saas_offer_release_immutable
  BEFORE UPDATE OR DELETE ON "SaasOfferRelease"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_offer_release_no_truncate
  BEFORE TRUNCATE ON "SaasOfferRelease"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

-- ---------------------------------------------------------------------------
-- A6: pacote agendado e registro de mudança andam juntos (conferido no commit,
-- em qualquer ordem dentro da transação, sem travar nada).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_subscription_pending_coherence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."pendingPackageCode" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "SaasSubscriptionChange"
    WHERE "subscriptionId" = NEW."id"
      AND "kind" = 'plan_change'
      AND "status" = 'scheduled'
      AND "toPackage" = NEW."pendingPackageCode"
  ) THEN
    RAISE EXCEPTION 'saas_pending_without_change' USING ERRCODE = '23514';
  END IF;
  -- E o inverso: agendamento ainda aberto precisa bater com o pacote pendente.
  IF EXISTS (
    SELECT 1 FROM "SaasSubscriptionChange"
    WHERE "subscriptionId" = NEW."id"
      AND "kind" = 'plan_change'
      AND "status" = 'scheduled'
      AND "toPackage" IS DISTINCT FROM NEW."pendingPackageCode"
  ) THEN
    RAISE EXCEPTION 'saas_change_without_pending' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER saas_subscription_pending_coherence
  AFTER INSERT OR UPDATE ON "SaasSubscription"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION saas_subscription_pending_coherence();

CREATE OR REPLACE FUNCTION saas_change_pending_coherence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."kind" = 'plan_change' AND NEW."status" = 'scheduled' AND NOT EXISTS (
    SELECT 1 FROM "SaasSubscription"
    WHERE "id" = NEW."subscriptionId"
      AND "pendingPackageCode" = NEW."toPackage"
  ) THEN
    RAISE EXCEPTION 'saas_change_without_pending' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER saas_change_pending_coherence
  AFTER INSERT OR UPDATE ON "SaasSubscriptionChange"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION saas_change_pending_coherence();

-- ---------------------------------------------------------------------------
-- Cobrança: a versão é congelada e é a que dá o preço.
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
