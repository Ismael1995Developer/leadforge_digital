-- Feature-015.6.2 — planejamento e agendamento de transições de versão.
-- Aditiva. Nada aqui troca a versão de organização, assinatura ou cobrança: o
-- estado `applied` existe para a 015.6.3 e o banco o recusa por enquanto.
--
-- * `SaasVersionTransition`: registro da transição (origem, destino, autor,
--   plano calculado, consentimento, período previsto, estado, idempotência).
--   Preço maior nasce `proposed` e só vira `scheduled` com o consentimento do
--   titular (D29). Uma transição viva (`proposed` ou `scheduled`) por
--   organização e produto.
-- * A liberação ganha o canal `migration_target`: o destino de uma transição é
--   a versão liberada como alvo de migração (só versão sem preço aprovado).
--
-- Regras que dependem de relógio (promoção ativa, período) ficam na aplicação,
-- que recebe o tempo por parâmetro; o banco confere o estrutural: autor,
-- versões, vínculo, assinatura, estados e unicidade.
--
-- Pré-condição: as migrations até 20261110120000 aplicadas. Não há coluna nova
-- em tabela existente nem CHECK sobre linhas existentes (o CHECK trocado do
-- canal é mais frouxo que o anterior).
-- Reversão: down.sql desta pasta (não é executado pelo `migrate deploy`).

-- CreateEnum
CREATE TYPE "SaasTransitionStatus" AS ENUM ('proposed', 'scheduled', 'cancelled', 'applied', 'expired');

-- CreateTable
CREATE TABLE "SaasVersionTransition" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "fromVersionId" TEXT NOT NULL,
    "toVersionId" TEXT NOT NULL,
    "status" "SaasTransitionStatus" NOT NULL,
    "effectiveKind" TEXT NOT NULL,
    "effectiveAt" TIMESTAMP(3),
    "plan" JSONB NOT NULL,
    "quoteHash" TEXT NOT NULL,
    "requiresConsent" BOOLEAN NOT NULL,
    "proposalExpiresAt" TIMESTAMP(3),
    "consentUserId" TEXT,
    "consentAt" TIMESTAMP(3),
    "consentQuoteHash" TEXT,
    "consentMeta" JSONB NOT NULL DEFAULT '{}',
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "cancelKey" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" TEXT,
    "appliedAt" TIMESTAMP(3),
    "expiredAt" TIMESTAMP(3),
    "expireReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasVersionTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasVersionTransition_idempotencyKey_key" ON "SaasVersionTransition"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "SaasVersionTransition_cancelKey_key" ON "SaasVersionTransition"("cancelKey");

-- CreateIndex
CREATE INDEX "SaasVersionTransition_organizationId_productId_status_idx" ON "SaasVersionTransition"("organizationId", "productId", "status");

-- CreateIndex
CREATE INDEX "SaasVersionTransition_toVersionId_idx" ON "SaasVersionTransition"("toVersionId");

-- CreateIndex
CREATE INDEX "SaasVersionTransition_subscriptionId_idx" ON "SaasVersionTransition"("subscriptionId");

-- AddForeignKey
ALTER TABLE "SaasVersionTransition" ADD CONSTRAINT "SaasVersionTransition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasVersionTransition" ADD CONSTRAINT "SaasVersionTransition_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasVersionTransition" ADD CONSTRAINT "SaasVersionTransition_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasVersionTransition" ADD CONSTRAINT "SaasVersionTransition_fromVersionId_fkey" FOREIGN KEY ("fromVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasVersionTransition" ADD CONSTRAINT "SaasVersionTransition_toVersionId_fkey" FOREIGN KEY ("toVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Regras de integridade
-- ============================================================================

-- Canal de liberação do destino das transições.
ALTER TABLE "SaasOfferRelease" DROP CONSTRAINT "SaasOfferRelease_channel_known";
ALTER TABLE "SaasOfferRelease"
  ADD CONSTRAINT "SaasOfferRelease_channel_known"
  CHECK ("channel" IN ('signup_default', 'migration_target'));

ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_kind_known"
  CHECK (
    ("effectiveKind" = 'immediate' AND "effectiveAt" IS NULL)
    OR ("effectiveKind" = 'next_period' AND "effectiveAt" IS NOT NULL)
  );
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_quote_hash"
  CHECK ("quoteHash" ~ '^[0-9a-f]{64}$'
         AND ("consentQuoteHash" IS NULL OR "consentQuoteHash" ~ '^[0-9a-f]{64}$'));
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_reason_len"
  CHECK (length(btrim("reason")) >= 10 AND length("actorUserId") > 0);
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_versions_differ"
  CHECK ("fromVersionId" <> "toVersionId");
-- Proposta (preço maior) tem prazo; consentimento é tudo ou nada.
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_consent_shape"
  CHECK (
    (NOT "requiresConsent" OR "proposalExpiresAt" IS NOT NULL)
    AND (("consentAt" IS NULL) = ("consentUserId" IS NULL))
    AND (("consentAt" IS NULL) = ("consentQuoteHash" IS NULL))
  );
-- Estado e consentimento andam juntos.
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

-- Uma transição viva por organização e produto.
CREATE UNIQUE INDEX "SaasVersionTransition_one_live"
  ON "SaasVersionTransition" ("organizationId", "productId")
  WHERE "status" IN ('proposed', 'scheduled');

CREATE OR REPLACE FUNCTION saas_version_transition_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound text;
  target record;
  last_release record;
  sub record;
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
    RAISE EXCEPTION 'saas_transition_actor_not_authorized'
      USING ERRCODE = '42501';
  END IF;

  -- Nasce proposta (preço maior) ou agendada (sem exigência de consentimento).
  IF NEW."status" NOT IN ('proposed', 'scheduled')
    OR (NEW."requiresConsent" AND NEW."status" <> 'proposed')
    OR (NOT NEW."requiresConsent" AND NEW."status" <> 'scheduled')
    OR NEW."consentAt" IS NOT NULL
  THEN
    RAISE EXCEPTION 'saas_transition_must_start_open' USING ERRCODE = '23514';
  END IF;

  -- A origem é a versão vinculada hoje à organização.
  SELECT "offerVersionId" INTO bound
  FROM "SaasOrganizationProduct"
  WHERE "organizationId" = NEW."organizationId" AND "productId" = NEW."productId";
  IF bound IS NULL OR bound <> NEW."fromVersionId" THEN
    RAISE EXCEPTION 'saas_transition_from_mismatch' USING ERRCODE = '23514';
  END IF;

  -- O destino é publicado, do mesmo produto e é o alvo de migração liberado.
  SELECT "limitsApproved", "publishedAt" INTO target
  FROM "SaasOfferVersion"
  WHERE "id" = NEW."toVersionId" AND "productId" = NEW."productId";
  IF NOT FOUND OR target."limitsApproved" IS NOT TRUE OR target."publishedAt" IS NULL THEN
    RAISE EXCEPTION 'saas_transition_to_invalid' USING ERRCODE = '23514';
  END IF;
  SELECT "status", "offerVersionId" INTO last_release
  FROM "SaasOfferRelease"
  WHERE "productId" = NEW."productId" AND "channel" = 'migration_target'
  ORDER BY "seq" DESC
  LIMIT 1;
  IF NOT FOUND OR last_release."status" <> 'released'
    OR last_release."offerVersionId" <> NEW."toVersionId"
  THEN
    RAISE EXCEPTION 'saas_transition_target_not_released' USING ERRCODE = '23514';
  END IF;

  -- Com assinatura viva, a transição é dela e ela precisa estar ativa.
  IF NEW."subscriptionId" IS NOT NULL THEN
    SELECT "organizationId", "productId", "offerVersionId", "status" INTO sub
    FROM "SaasSubscription" WHERE "id" = NEW."subscriptionId";
    IF NOT FOUND OR sub."organizationId" <> NEW."organizationId"
      OR sub."productId" <> NEW."productId"
      OR sub."offerVersionId" <> NEW."fromVersionId"
      OR sub."status" <> 'active'
    THEN
      RAISE EXCEPTION 'saas_transition_subscription_invalid' USING ERRCODE = '23514';
    END IF;
    IF NEW."effectiveKind" <> 'next_period' THEN
      RAISE EXCEPTION 'saas_transition_effective_mismatch' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM "SaasSubscription"
      WHERE "organizationId" = NEW."organizationId"
        AND "productId" = NEW."productId"
        AND "status" NOT IN ('ended', 'refunded', 'abandoned')
    ) THEN
      RAISE EXCEPTION 'saas_transition_subscription_required' USING ERRCODE = '23514';
    END IF;
    IF NEW."effectiveKind" <> 'immediate' THEN
      RAISE EXCEPTION 'saas_transition_effective_mismatch' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_version_transition_insert_guard
  BEFORE INSERT ON "SaasVersionTransition"
  FOR EACH ROW EXECUTE FUNCTION saas_version_transition_insert_guard();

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

CREATE TRIGGER saas_version_transition_update_guard
  BEFORE UPDATE ON "SaasVersionTransition"
  FOR EACH ROW EXECUTE FUNCTION saas_version_transition_update_guard();

CREATE TRIGGER saas_version_transition_no_delete
  BEFORE DELETE ON "SaasVersionTransition"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_version_transition_no_truncate
  BEFORE TRUNCATE ON "SaasVersionTransition"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
