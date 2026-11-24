-- ============================================================================
-- Feature-050.1 — Inventário das versões de oferta do LegisPro — SOMENTE LEITURA
--
-- Rode ANTES de saas-reset-versoes-oferta.aplicar.sql. Ele diz se o reset
-- pode ser aplicado (Q05) e por quê.
--
-- Como rodar na VPS (dentro do container do Postgres):
--   docker exec -i leadforge_postgres psql -U leadforge -d leadforge -v ON_ERROR_STOP=1 < Back_end/database/sql/saas-reset-versoes-oferta.inventario.sql
--
-- Garantias:
--   * A transação é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, números de versão, datas, etapa do preço e contagens.
--     Nenhum nome, e-mail, valor de cobrança nem dado de cliente.
--   * Produto fixo: erp_juridico (LegisPro).
--
-- Versão em vigor = a PUBLICADA de maior número (a mesma regra do painel,
-- latestPublished em Back_end/src/lib/saas-catalog/offer-editing.ts).
--
-- Cada consulta termina com ponto e vírgula no fim da linha. Não use ponto e
-- vírgula dentro de comentários: o teste separa por ele.
-- ============================================================================

BEGIN TRANSACTION READ ONLY;

-- Q01 — Versões do produto, da mais nova para a mais antiga.
WITH produto AS (
  SELECT id FROM "SaasProduct" WHERE key = 'erp_juridico'
), vigor AS (
  SELECT v.id FROM "SaasOfferVersion" v, produto p
   WHERE v."productId" = p.id AND v."publishedAt" IS NOT NULL
   ORDER BY v."versionNumber" DESC LIMIT 1
)
SELECT v."versionNumber" AS "numero", v.id AS "versaoId",
       v."publishedAt" AS "publicadaEm", v."limitsApproved" AS "limitesAprovados",
       v.snapshot #>> '{pricing,stage}' AS "etapaPreco",
       (v.id = (SELECT id FROM vigor)) AS "emVigor"
  FROM "SaasOfferVersion" v, produto p
 WHERE v."productId" = p.id
 ORDER BY v."versionNumber" DESC;

-- Q02 — Uso de cada versão por tabela. As colunas de cliente bloqueiam o reset
-- quando a versão não é a em vigor. Liberações e rascunho são internos.
WITH produto AS (
  SELECT id FROM "SaasProduct" WHERE key = 'erp_juridico'
)
SELECT v."versionNumber" AS "numero",
       (SELECT count(*) FROM "SaasOrganizationProduct" x WHERE x."offerVersionId" = v.id)::int AS "organizacoes",
       (SELECT count(*) FROM "SaasPromotionGrant" x WHERE x."offerVersionId" = v.id)::int AS "promocoes",
       (SELECT count(*) FROM "SaasPackageAssignment" x WHERE x."offerVersionId" = v.id)::int AS "pacotes",
       (SELECT count(*) FROM "SaasAddonGrant" x WHERE x."offerVersionId" = v.id)::int AS "extrasConcedidos",
       (SELECT count(*) FROM "SaasProvision" x WHERE x."offerVersionId" = v.id)::int AS "provisoes",
       (SELECT count(*) FROM "SaasSubscription" x WHERE x."offerVersionId" = v.id)::int AS "assinaturas",
       (SELECT count(*) FROM "SaasSubscriptionChange" x WHERE x."offerVersionId" = v.id)::int AS "mudancasAssinatura",
       (SELECT count(*) FROM "SaasSubscriptionAddon" x WHERE x."offerVersionId" = v.id)::int AS "extrasAssinatura",
       (SELECT count(*) FROM "SaasCharge" x WHERE x."offerVersionId" = v.id)::int AS "cobrancas",
       (SELECT count(*) FROM "SaasServiceOrder" x WHERE x."offerVersionId" = v.id)::int AS "pedidosServico",
       (SELECT count(*) FROM "SaasVersionTransition" x WHERE x."fromVersionId" = v.id OR x."toVersionId" = v.id)::int AS "transicoes",
       (SELECT count(*) FROM "SaasOfferRelease" x WHERE x."offerVersionId" = v.id)::int AS "liberacoes",
       (SELECT count(*) FROM "SaasOfferDraft" x WHERE x."baseVersionId" = v.id)::int AS "rascunhos"
  FROM "SaasOfferVersion" v, produto p
 WHERE v."productId" = p.id
 ORDER BY v."versionNumber" DESC;

-- Q03 — Últimas liberações por canal. Em cada canal vale a de maior seq já
-- vigente (valeDesde vazio ou no passado), como em release.ts currentRelease.
WITH produto AS (
  SELECT id FROM "SaasProduct" WHERE key = 'erp_juridico'
)
SELECT r.channel AS "canal", r.seq, v."versionNumber" AS "numero", r.status,
       r."effectiveFrom" AS "valeDesde", r."createdAt" AS "criadaEm"
  FROM "SaasOfferRelease" r
  JOIN "SaasOfferVersion" v ON v.id = r."offerVersionId"
  JOIN produto p ON p.id = r."productId"
 ORDER BY r.seq DESC
 LIMIT 10;

-- Q04 — Quem é dono das tabelas (o reset desliga trigger, o que exige ser o dono).
SELECT t.tablename AS "tabela", t.tableowner AS "dono", current_user AS "usuarioAtual",
       (t.tableowner = current_user) AS "podeDesligarTrigger"
  FROM pg_tables t
 WHERE t.schemaname = current_schema()
   AND t.tablename IN ('SaasOfferVersion', 'SaasOfferRelease')
 ORDER BY t.tablename;

-- Q05 — Veredito. bloqueiosCliente > 0 ou liberacaoEmVersaoAntiga = true: o
-- aplicar.sql ABORTA sem gravar nada. liberacaoEmVersaoAntiga = em algum
-- canal, a liberação vigente ou uma agendada aponta para versão antiga
-- (apagá-la mudaria o que o cadastro entrega).
WITH produto AS (
  SELECT id FROM "SaasProduct" WHERE key = 'erp_juridico'
), vigor AS (
  SELECT v.id, v."versionNumber" FROM "SaasOfferVersion" v, produto p
   WHERE v."productId" = p.id AND v."publishedAt" IS NOT NULL
   ORDER BY v."versionNumber" DESC LIMIT 1
), antigas AS (
  SELECT v.id FROM "SaasOfferVersion" v, produto p
   WHERE v."productId" = p.id AND v.id IS DISTINCT FROM (SELECT id FROM vigor)
), vigentes AS (
  SELECT DISTINCT ON (r.channel) r."offerVersionId"
    FROM "SaasOfferRelease" r, produto p
   WHERE r."productId" = p.id
     AND (r."effectiveFrom" IS NULL OR r."effectiveFrom" <= now())
   ORDER BY r.channel, r.seq DESC
), agendadas AS (
  SELECT r."offerVersionId" FROM "SaasOfferRelease" r, produto p
   WHERE r."productId" = p.id AND r."effectiveFrom" > now()
)
SELECT (SELECT "versionNumber" FROM vigor) AS "numeroEmVigor",
       (SELECT count(*) FROM antigas)::int AS "versoesAntigas",
       ((SELECT count(*) FROM "SaasOrganizationProduct" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasPromotionGrant" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasPackageAssignment" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasAddonGrant" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasProvision" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasSubscription" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasSubscriptionChange" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasSubscriptionAddon" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasCharge" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasServiceOrder" x WHERE x."offerVersionId" IN (SELECT id FROM antigas))
      + (SELECT count(*) FROM "SaasVersionTransition" x WHERE x."fromVersionId" IN (SELECT id FROM antigas) OR x."toVersionId" IN (SELECT id FROM antigas))
       )::int AS "bloqueiosCliente",
       EXISTS (SELECT 1 FROM (SELECT "offerVersionId" FROM vigentes UNION ALL SELECT "offerVersionId" FROM agendadas) l
                WHERE l."offerVersionId" IN (SELECT id FROM antigas)) AS "liberacaoEmVersaoAntiga";

ROLLBACK;
