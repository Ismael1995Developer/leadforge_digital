-- Bug-048: a renovação que troca a versão da oferta passa a levar o cupom e o
-- crédito. A trava da transição comparava todas as linhas da cobrança com o
-- preço da versão de origem e recusava as linhas negativas. Só a conferência
-- do teto muda; o resto da função é o da 20261112120000. Nenhum dado muda.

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
  list_total bigint := 0;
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
    -- Bug-048: o teto vale para o preço de LISTA (linhas positivas). As linhas
    -- negativas (`discount.*`, `credit.*`), já conferidas na criação da
    -- cobrança, só diminuem o valor e não podem esconder um aumento.
    SELECT COALESCE(SUM((l ->> 'amountCents')::bigint), 0) INTO list_total
    FROM jsonb_array_elements(ch."lines") AS l
    WHERE (l ->> 'amountCents')::bigint > 0;
    IF NEW."requiresConsent" THEN
      consented := NEW."consentMeta" ->> 'priceNextCents';
      IF consented IS NULL OR consented !~ '^[0-9]+$'
        OR list_total > consented::bigint
      THEN
        RAISE EXCEPTION 'saas_transition_price_increase' USING ERRCODE = '23514';
      END IF;
    ELSE
      SELECT "snapshot" INTO src_snapshot
      FROM "SaasOfferVersion" WHERE "id" = NEW."fromVersionId";
      FOR line IN SELECT * FROM jsonb_array_elements(ch."lines") LOOP
        CONTINUE WHEN (line ->> 'amountCents')::bigint < 0;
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
      IF list_total > source_total THEN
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
