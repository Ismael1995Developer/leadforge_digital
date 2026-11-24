-- ============================================================================
-- Feature-050.2 — Recomeça a numeração das versões de oferta do LegisPro — ESCREVE
--
-- Decisão do dono em 2026-11-23 (exceção registrada em docs/architecture.md,
-- "Reset das versões de oferta do LegisPro"). Uma vez, antes do lançamento.
--
-- O que faz, tudo ou nada (é UM comando DO: falhou, nada fica gravado):
--   1. trava a publicação de oferta do produto (a mesma trava do painel);
--   2. versão em vigor = a PUBLICADA de maior número; as outras são antigas;
--   3. ABORTA se alguma organização, concessão, provisão, assinatura, mudança,
--      cobrança, pedido de serviço ou transição aponta para versão antiga, ou
--      se a liberação vigente/agendada de algum canal aponta para uma antiga;
--   4. apaga o rascunho com base antiga, as liberações das antigas e as
--      versões antigas;
--   5. a versão em vigor vira a número 1 — mesmo id, conteúdo e preço;
--   6. grava a trilha saas.offer_versions_reset (só números e contagens).
-- Rodar de novo, já zerado, não muda nada.
--
-- Antes: backup e o inventário (saas-reset-versoes-oferta.inventario.sql).
-- Como rodar na VPS (dentro do container do Postgres):
--   docker exec -i leadforge_postgres psql -U leadforge -d leadforge -v ON_ERROR_STOP=1 < Back_end/database/sql/saas-reset-versoes-oferta.aplicar.sql
-- Saída esperada: NOTICE "reset_concluido ..." ou "reset_nada_a_fazer".
-- Erro "reset_abortado ..." = nada foi alterado; a mensagem diz o motivo.
--
-- As travas de imutabilidade (saas_offer_version_immutable e
-- saas_offer_release_immutable) são desligadas só para o comando que precisa
-- e religadas em seguida, dentro da mesma transação. Se algo falhar no meio,
-- o ROLLBACK também as devolve (DDL é transacional no Postgres).
-- ============================================================================
DO $reset$
DECLARE
  v_produto CONSTANT text := 'erp_juridico';
  v_product_id text;
  v_vigor_id text;
  v_vigor_numero int;
  v_antigas text[];
  v_numeros_antigos int[];
  v_bloqueios jsonb;
  v_total bigint;
  v_liberacao_antiga boolean;
  v_rascunhos int;
  v_liberacoes int;
  v_versoes int;
BEGIN
  SELECT id INTO v_product_id FROM "SaasProduct" WHERE key = v_produto;
  IF v_product_id IS NULL THEN
    RAISE EXCEPTION 'reset_abortado: produto % inexistente', v_produto;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('saas-offer-publish:' || v_product_id)::bigint);

  SELECT id, "versionNumber" INTO v_vigor_id, v_vigor_numero
    FROM "SaasOfferVersion"
   WHERE "productId" = v_product_id AND "publishedAt" IS NOT NULL
   ORDER BY "versionNumber" DESC
   LIMIT 1;
  IF v_vigor_id IS NULL THEN
    RAISE EXCEPTION 'reset_abortado: produto % sem versão publicada', v_produto;
  END IF;

  SELECT COALESCE(array_agg(id), '{}'), COALESCE(array_agg("versionNumber" ORDER BY "versionNumber"), '{}')
    INTO v_antigas, v_numeros_antigos
    FROM "SaasOfferVersion"
   WHERE "productId" = v_product_id AND id <> v_vigor_id;

  IF cardinality(v_antigas) = 0 AND v_vigor_numero = 1 THEN
    RAISE NOTICE 'reset_nada_a_fazer: % já está só na versão 1', v_produto;
    RETURN;
  END IF;

  v_bloqueios := jsonb_build_object(
    'organizacoes', (SELECT count(*) FROM "SaasOrganizationProduct" WHERE "offerVersionId" = ANY (v_antigas)),
    'promocoes', (SELECT count(*) FROM "SaasPromotionGrant" WHERE "offerVersionId" = ANY (v_antigas)),
    'pacotes', (SELECT count(*) FROM "SaasPackageAssignment" WHERE "offerVersionId" = ANY (v_antigas)),
    'extrasConcedidos', (SELECT count(*) FROM "SaasAddonGrant" WHERE "offerVersionId" = ANY (v_antigas)),
    'provisoes', (SELECT count(*) FROM "SaasProvision" WHERE "offerVersionId" = ANY (v_antigas)),
    'assinaturas', (SELECT count(*) FROM "SaasSubscription" WHERE "offerVersionId" = ANY (v_antigas)),
    'mudancasAssinatura', (SELECT count(*) FROM "SaasSubscriptionChange" WHERE "offerVersionId" = ANY (v_antigas)),
    'extrasAssinatura', (SELECT count(*) FROM "SaasSubscriptionAddon" WHERE "offerVersionId" = ANY (v_antigas)),
    'cobrancas', (SELECT count(*) FROM "SaasCharge" WHERE "offerVersionId" = ANY (v_antigas)),
    'pedidosServico', (SELECT count(*) FROM "SaasServiceOrder" WHERE "offerVersionId" = ANY (v_antigas)),
    'transicoes', (SELECT count(*) FROM "SaasVersionTransition" WHERE "fromVersionId" = ANY (v_antigas) OR "toVersionId" = ANY (v_antigas))
  );
  SELECT COALESCE(sum(value::bigint), 0) INTO v_total FROM jsonb_each_text(v_bloqueios);
  IF v_total > 0 THEN
    RAISE EXCEPTION 'reset_abortado: há cliente em versão antiga, nada foi alterado %', v_bloqueios;
  END IF;

  -- Liberação vigente (maior seq já valendo, por canal) ou agendada numa
  -- versão antiga: apagá-la mudaria o que o cadastro entrega.
  SELECT EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT ON (r.channel) r."offerVersionId"
        FROM "SaasOfferRelease" r
       WHERE r."productId" = v_product_id
         AND (r."effectiveFrom" IS NULL OR r."effectiveFrom" <= now())
       ORDER BY r.channel, r.seq DESC
    ) vigente
    WHERE vigente."offerVersionId" = ANY (v_antigas)
  ) OR EXISTS (
    SELECT 1 FROM "SaasOfferRelease" r
     WHERE r."productId" = v_product_id
       AND r."effectiveFrom" > now()
       AND r."offerVersionId" = ANY (v_antigas)
  ) INTO v_liberacao_antiga;
  IF v_liberacao_antiga THEN
    RAISE EXCEPTION 'reset_abortado: o cadastro está liberado (ou agendado) numa versão antiga; libere a versão em vigor antes. Nada foi alterado';
  END IF;

  DELETE FROM "SaasOfferDraft"
   WHERE "productId" = v_product_id AND "baseVersionId" = ANY (v_antigas);
  GET DIAGNOSTICS v_rascunhos = ROW_COUNT;

  ALTER TABLE "SaasOfferRelease" DISABLE TRIGGER saas_offer_release_immutable;
  DELETE FROM "SaasOfferRelease"
   WHERE "productId" = v_product_id AND "offerVersionId" = ANY (v_antigas);
  GET DIAGNOSTICS v_liberacoes = ROW_COUNT;
  ALTER TABLE "SaasOfferRelease" ENABLE TRIGGER saas_offer_release_immutable;

  PERFORM set_config('saas.maintenance', 'on', true);
  DELETE FROM "SaasOfferVersion" WHERE id = ANY (v_antigas);
  GET DIAGNOSTICS v_versoes = ROW_COUNT;
  PERFORM set_config('saas.maintenance', 'off', true);

  IF v_vigor_numero <> 1 THEN
    ALTER TABLE "SaasOfferVersion" DISABLE TRIGGER saas_offer_version_immutable;
    UPDATE "SaasOfferVersion" SET "versionNumber" = 1 WHERE id = v_vigor_id;
    ALTER TABLE "SaasOfferVersion" ENABLE TRIGGER saas_offer_version_immutable;
  END IF;

  IF (SELECT count(*) FROM "SaasOfferVersion" WHERE "productId" = v_product_id) <> 1
     OR (SELECT "versionNumber" FROM "SaasOfferVersion" WHERE id = v_vigor_id) <> 1 THEN
    RAISE EXCEPTION 'reset_abortado: conferência final falhou, nada foi alterado';
  END IF;

  INSERT INTO "CommercialFlowEvent" (id, "tenantId", space, type, message, metadata, "createdAt")
  VALUES (
    gen_random_uuid()::text, 'leadforge', 'marketing', 'saas.offer_versions_reset',
    format('Oferta %s: versão %s passou a ser a versão 1 (%s versões antigas removidas)',
           v_produto, v_vigor_numero, v_versoes),
    jsonb_build_object(
      'productKey', v_produto,
      'versaoEmVigorAntes', v_vigor_numero,
      'numerosRemovidos', to_jsonb(v_numeros_antigos),
      'versoesRemovidas', v_versoes,
      'liberacoesRemovidas', v_liberacoes,
      'rascunhosRemovidos', v_rascunhos,
      'feature', 'Feature-050'
    ),
    now()
  );

  RAISE NOTICE 'reset_concluido: % versão % -> 1; removidas % versões, % liberações, % rascunho(s)',
    v_produto, v_vigor_numero, v_versoes, v_liberacoes, v_rascunhos;
END
$reset$;
