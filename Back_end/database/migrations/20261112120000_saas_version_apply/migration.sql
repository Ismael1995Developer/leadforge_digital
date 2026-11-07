-- Feature-015.6.3 — aplicação segura de versões de oferta (D32).
-- Aditiva no esquema; troca guards (funções) já existentes por versões que
-- aceitam UMA exceção estreita, sempre ancorada numa transição AGENDADA:
--
-- * `SaasVersionTransition.chargeId` (único, FK) e `issuedAt`: a cobrança de
--   destino da renovação. Preço no teto (consentido ou preço da origem).
-- * Cobrança em versão diferente da assinatura: só para o período em que a
--   transição entra em vigor, com assinatura ativa e transição agendada.
-- * Assinatura: `offerVersionId` só muda para o destino de uma transição
--   agendada com cobrança paga que cobre o período atual. Pagamento antecipado
--   rola o período mas NÃO troca a versão (D32): a troca é um passo à parte.
-- * Vínculo (`SaasOrganizationProduct`): a troca de `offerVersionId` deixa de
--   ser proibida em bloco e passa a exigir a mesma transição agendada.
-- * Estado `applied` com condições estritas; `expired` também para transição
--   agendada que perdeu a cobrança viva; cancelar após emitir a cobrança é
--   recusado.
-- * Constraint trigger deferida: assinatura não terminal e vínculo nunca ficam
--   em versões diferentes no commit.
-- Nenhum parâmetro de sessão autoriza nada. Reversão: down.sql desta pasta.

ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'transition_invalidated';
ALTER TYPE "SaasReconciliationKind" ADD VALUE IF NOT EXISTS 'transition_not_applied';

ALTER TABLE "SaasVersionTransition" ADD COLUMN "chargeId" TEXT;
ALTER TABLE "SaasVersionTransition" ADD COLUMN "issuedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "SaasVersionTransition_chargeId_key" ON "SaasVersionTransition"("chargeId");

ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_chargeId_fkey"
  FOREIGN KEY ("chargeId") REFERENCES "SaasCharge"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_charge_shape"
  CHECK (("chargeId" IS NULL) = ("issuedAt" IS NULL));

ALTER TABLE "SaasVersionTransition" DROP CONSTRAINT "SaasVersionTransition_status_shape";
ALTER TABLE "SaasVersionTransition"
  ADD CONSTRAINT "SaasVersionTransition_status_shape"
  CHECK (
    ("status" = 'proposed' AND "requiresConsent" AND "consentAt" IS NULL)
    OR ("status" = 'scheduled'
        AND (NOT "requiresConsent" OR ("consentAt" IS NOT NULL AND "consentQuoteHash" = "quoteHash")))
    OR ("status" = 'cancelled' AND "cancelledAt" IS NOT NULL
        AND "cancelledByUserId" IS NOT NULL AND "cancelReason" IS NOT NULL
        AND length(btrim("cancelReason")) >= 10)
    OR ("status" = 'applied' AND "appliedAt" IS NOT NULL
        AND (NOT "requiresConsent" OR "consentAt" IS NOT NULL))
    OR ("status" = 'expired' AND "expiredAt" IS NOT NULL
        AND "expireReason" IS NOT NULL AND length(btrim("expireReason")) >= 5)
  );

-- ---------------------------------------------------------------------------
-- Cobrança: versão de destino só mediante transição agendada.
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

-- ---------------------------------------------------------------------------
-- Assinatura: troca de versão só por transição agendada e paga.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_subscription_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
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

  -- A versão da assinatura só muda por uma transição AGENDADA cuja cobrança de
  -- destino já foi paga e cobre o período em que a assinatura está (Feature-
  -- 015.6.3). A vigência no tempo é conferida na aplicação (o banco não tem o
  -- relógio da aplicação) e o instante fica na transição (`appliedAt`).
  IF NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId" THEN
    IF OLD."status" IN ('ended', 'refunded', 'abandoned', 'pending_payment')
      OR NOT EXISTS (
        SELECT 1
        FROM "SaasVersionTransition" t
        JOIN "SaasCharge" c ON c."id" = t."chargeId"
        WHERE t."subscriptionId" = OLD."id"
          AND t."status" = 'scheduled'
          AND t."fromVersionId" = OLD."offerVersionId"
          AND t."toVersionId" = NEW."offerVersionId"
          AND c."status" = 'paid'
          AND c."offerVersionId" = NEW."offerVersionId"
          AND c."periodStart" = t."effectiveAt"
          AND NEW."currentPeriodStart" = c."periodStart"
          AND NEW."currentPeriodEnd" = c."periodEnd"
      )
    THEN
      RAISE EXCEPTION 'saas_subscription_version_frozen'
        USING ERRCODE = '55000';
    END IF;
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
      SELECT 1 FROM "SaasCharge" c
      WHERE c."subscriptionId" = NEW."id"
        AND c."periodStart" = NEW."currentPeriodStart"
        AND c."periodEnd" = NEW."currentPeriodEnd"
        AND c."packageCode" = NEW."packageCode"
        AND c."status" = 'paid'
        -- A versão da cobrança paga é a da assinatura, ou a de uma transição
        -- agendada que a assinatura ainda vai adotar na vigência (pagamento
        -- antecipado: o período rola, a versão só troca no `periodStart`).
        AND (
          c."offerVersionId" = NEW."offerVersionId"
          OR EXISTS (
            SELECT 1 FROM "SaasVersionTransition" t
            WHERE t."chargeId" = c."id"
              AND t."status" = 'scheduled'
              AND t."fromVersionId" = NEW."offerVersionId"
          )
        )
    ) THEN
      RAISE EXCEPTION 'saas_subscription_unpaid_period'
        USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Transição: associação da cobrança, aplicação, vencimento e cancelamento.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_version_transition_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ch record;
  sub record;
  src_snapshot jsonb;
  line jsonb;
  code text;
  parts text[];
  price text;
  source_total bigint := 0;
  consented text;
  bound text;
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
    -- A cobrança de destino associada nunca muda nem se desfaz.
    OR (OLD."chargeId" IS NOT NULL
        AND (NEW."chargeId" IS DISTINCT FROM OLD."chargeId"
             OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"))
  THEN
    RAISE EXCEPTION 'saas_transition_frozen' USING ERRCODE = '55000';
  END IF;

  IF OLD."status" IN ('cancelled', 'applied', 'expired') THEN
    RAISE EXCEPTION 'saas_transition_final' USING ERRCODE = '55000';
  END IF;

  -- Associação da cobrança de destino (uma vez, só agendada): cobrança aberta
  -- da mesma assinatura, na versão de destino, no período da vigência, e com
  -- valor dentro do teto: o consentido (preço maior) ou o preço das MESMAS
  -- linhas na versão de origem (sem aumento, sem novo aceite).
  IF OLD."chargeId" IS NULL AND NEW."chargeId" IS NOT NULL THEN
    IF OLD."status" <> 'scheduled' OR NEW."status" <> 'scheduled'
      OR NEW."issuedAt" IS NULL
    THEN
      RAISE EXCEPTION 'saas_transition_charge_state' USING ERRCODE = '55000';
    END IF;
    SELECT * INTO ch FROM "SaasCharge" WHERE "id" = NEW."chargeId";
    IF NOT FOUND
      OR ch."subscriptionId" IS DISTINCT FROM NEW."subscriptionId"
      OR ch."offerVersionId" <> NEW."toVersionId"
      OR ch."status" <> 'open'
      OR ch."periodStart" IS DISTINCT FROM NEW."effectiveAt"
    THEN
      RAISE EXCEPTION 'saas_transition_charge_mismatch' USING ERRCODE = '23514';
    END IF;
    IF NEW."requiresConsent" THEN
      consented := NEW."consentMeta" ->> 'priceNextCents';
      IF consented IS NULL OR consented !~ '^[0-9]+$'
        OR ch."amountCents" > consented::bigint
      THEN
        RAISE EXCEPTION 'saas_transition_price_increase' USING ERRCODE = '23514';
      END IF;
    ELSE
      SELECT "snapshot" INTO src_snapshot
      FROM "SaasOfferVersion" WHERE "id" = NEW."fromVersionId";
      FOR line IN SELECT * FROM jsonb_array_elements(ch."lines") LOOP
        code := line ->> 'code';
        parts := string_to_array(code, '.');
        IF parts[1] = 'addon' THEN
          price := src_snapshot #>> ARRAY['pricing', 'addons', parts[2],
            CASE parts[3] WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END];
        ELSE
          price := src_snapshot #>> ARRAY['pricing', 'packages', parts[1],
            CASE parts[2] WHEN 'monthly' THEN 'monthlyCents' ELSE 'yearlyCents' END];
        END IF;
        IF price IS NULL OR price !~ '^[0-9]+$' THEN
          -- Linha sem preço na origem: não há como provar que não aumentou.
          RAISE EXCEPTION 'saas_transition_price_increase' USING ERRCODE = '23514';
        END IF;
        source_total := source_total + price::bigint;
      END LOOP;
      IF ch."amountCents" > source_total THEN
        RAISE EXCEPTION 'saas_transition_price_increase' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Depois que a cobrança de destino foi emitida, cancelar é recusado: o
  -- tratamento financeiro dela não é desta transição.
  IF NEW."status" = 'cancelled' AND OLD."chargeId" IS NOT NULL THEN
    RAISE EXCEPTION 'saas_transition_charge_issued' USING ERRCODE = '55000';
  END IF;

  -- Aplicação: troca efetiva de versão, só de transição agendada, uma vez, com
  -- assinatura e vínculo já na versão de destino (ou o caminho Free).
  IF NEW."status" = 'applied' THEN
    IF OLD."status" <> 'scheduled' OR NEW."appliedAt" IS NULL THEN
      RAISE EXCEPTION 'saas_transition_apply_state' USING ERRCODE = '55000';
    END IF;
    SELECT "offerVersionId" INTO bound
    FROM "SaasOrganizationProduct"
    WHERE "organizationId" = OLD."organizationId" AND "productId" = OLD."productId";
    IF bound IS DISTINCT FROM OLD."toVersionId" THEN
      RAISE EXCEPTION 'saas_transition_apply_binding' USING ERRCODE = '55000';
    END IF;
    IF OLD."subscriptionId" IS NOT NULL THEN
      SELECT s."offerVersionId" AS version, s."currentPeriodStart" AS pstart
        INTO sub
      FROM "SaasSubscription" s WHERE s."id" = OLD."subscriptionId";
      SELECT * INTO ch FROM "SaasCharge" WHERE "id" = OLD."chargeId";
      IF OLD."chargeId" IS NULL OR NOT FOUND
        OR ch."status" <> 'paid'
        OR ch."offerVersionId" <> OLD."toVersionId"
        OR sub.version IS DISTINCT FROM OLD."toVersionId"
        OR sub.pstart IS DISTINCT FROM ch."periodStart"
        OR NEW."appliedAt" < OLD."effectiveAt"
      THEN
        RAISE EXCEPTION 'saas_transition_apply_payment' USING ERRCODE = '55000';
      END IF;
    ELSE
      IF OLD."effectiveKind" <> 'immediate' OR OLD."chargeId" IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM "SaasSubscription"
          WHERE "organizationId" = OLD."organizationId"
            AND "productId" = OLD."productId"
            AND "status" NOT IN ('ended', 'refunded', 'abandoned')
        )
      THEN
        RAISE EXCEPTION 'saas_transition_apply_free' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  -- Vencer: proposta sem aceite depois do prazo (ou da vigência), ou
  -- transição agendada que ficou sem cobrança viva (cobrança de destino nula,
  -- anulada, expirada, estornada, contestada ou assinatura terminal).
  IF NEW."status" = 'expired' AND OLD."status" = 'scheduled' THEN
    IF OLD."chargeId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "SaasCharge" c
      WHERE c."id" = OLD."chargeId"
        AND c."status" IN ('void', 'expired', 'refunded', 'charged_back')
    ) AND NOT EXISTS (
      SELECT 1 FROM "SaasSubscription" s
      WHERE s."id" = OLD."subscriptionId"
        AND s."status" IN ('ended', 'refunded', 'abandoned')
    ) THEN
      RAISE EXCEPTION 'saas_transition_not_expirable' USING ERRCODE = '55000';
    END IF;
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'proposed' AND NEW."status" IN ('scheduled', 'cancelled', 'expired'))
      OR (OLD."status" = 'scheduled' AND NEW."status" IN ('cancelled', 'applied', 'expired'))
    ) THEN
      RAISE EXCEPTION 'saas_transition_status: % -> %', OLD."status", NEW."status"
        USING ERRCODE = '55000';
    END IF;
  END IF;

  -- Só proposta sem aceite vence, e só depois do prazo dela (auditável: o
  -- instante e o motivo ficam na própria linha; liberam o índice de transição viva).
  IF NEW."status" = 'expired' AND OLD."status" = 'proposed' AND (
    OLD."proposalExpiresAt" IS NULL
    OR NEW."expiredAt" IS NULL
    OR (NEW."expiredAt" < OLD."proposalExpiresAt"
        AND (OLD."effectiveAt" IS NULL OR NEW."expiredAt" < OLD."effectiveAt"))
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

  IF NEW."appliedAt" IS DISTINCT FROM OLD."appliedAt"
    AND NEW."status" <> 'applied'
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

-- ---------------------------------------------------------------------------
-- Vínculo: a troca de versão deixa de ser proibida em bloco.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS saas_organization_product_immutable ON "SaasOrganizationProduct";

CREATE OR REPLACE FUNCTION saas_organization_product_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  t record;
  sub_version text;
BEGIN
  IF (to_jsonb(NEW) - 'offerVersionId') IS DISTINCT FROM (to_jsonb(OLD) - 'offerVersionId')
    OR NEW."offerVersionId" IS NOT DISTINCT FROM OLD."offerVersionId"
  THEN
    RAISE EXCEPTION 'saas_immutable: % em %', TG_OP, TG_TABLE_NAME
      USING ERRCODE = '55000';
  END IF;
  SELECT * INTO t
  FROM "SaasVersionTransition"
  WHERE "organizationId" = OLD."organizationId"
    AND "productId" = OLD."productId"
    AND "status" = 'scheduled'
    AND "fromVersionId" = OLD."offerVersionId"
    AND "toVersionId" = NEW."offerVersionId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'saas_binding_version_frozen' USING ERRCODE = '55000';
  END IF;
  IF t."subscriptionId" IS NOT NULL THEN
    -- A assinatura já foi para o destino, pela cobrança paga (guard próprio).
    SELECT "offerVersionId" INTO sub_version
    FROM "SaasSubscription" WHERE "id" = t."subscriptionId";
    IF sub_version IS DISTINCT FROM NEW."offerVersionId" THEN
      RAISE EXCEPTION 'saas_binding_version_frozen' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF t."effectiveKind" <> 'immediate' OR EXISTS (
      SELECT 1 FROM "SaasSubscription"
      WHERE "organizationId" = OLD."organizationId"
        AND "productId" = OLD."productId"
        AND "status" NOT IN ('ended', 'refunded', 'abandoned')
    ) THEN
      RAISE EXCEPTION 'saas_binding_version_frozen' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_organization_product_update_guard
  BEFORE UPDATE ON "SaasOrganizationProduct"
  FOR EACH ROW EXECUTE FUNCTION saas_organization_product_update_guard();

CREATE TRIGGER saas_organization_product_no_delete
  BEFORE DELETE ON "SaasOrganizationProduct"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

-- ---------------------------------------------------------------------------
-- No commit, assinatura não terminal e vínculo estão na mesma versão.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saas_version_coherence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  org text := NEW."organizationId";
  prod text := NEW."productId";
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SaasSubscription" s
    JOIN "SaasOrganizationProduct" b
      ON b."organizationId" = s."organizationId" AND b."productId" = s."productId"
    WHERE s."organizationId" = org
      AND s."productId" = prod
      AND s."status" NOT IN ('ended', 'refunded', 'abandoned')
      AND s."offerVersionId" <> b."offerVersionId"
  ) THEN
    RAISE EXCEPTION 'saas_version_divergence' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER saas_subscription_version_coherence
  AFTER INSERT OR UPDATE ON "SaasSubscription"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION saas_version_coherence();

CREATE CONSTRAINT TRIGGER saas_binding_version_coherence
  AFTER UPDATE ON "SaasOrganizationProduct"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION saas_version_coherence();
