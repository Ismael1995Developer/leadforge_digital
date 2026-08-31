-- CRM: o pipeline "Comercial" do Space marketing evolui pra "Prospecção"
-- (9 etapas nomeadas), e nasce um pipeline separado "Aquisição Digital"
-- pras 2 etapas de Site Packages que hoje vivem misturadas no comercial
-- (Checkout iniciado / Teste 7 dias). 100% em cima de dado existente —
-- nenhuma coluna muda de tipo/obrigatoriedade, nenhum enum novo.
--
-- Preserva histórico de propósito: todo UPDATE troca só nome/slug/order/
-- pipelineId de linhas que JÁ EXISTEM (mesmo id de Pipeline/PipelineStage/
-- Deal, sempre) — nunca delete/recreate. Proposal/Contract/Invoice/
-- CommercialFlowEvent não têm nenhuma coluna que referencie Pipeline/
-- PipelineStage (só Deal.id via dealId), então não precisam de nenhum
-- ajuste aqui.
--
-- Escopado por space='marketing' em todo passo — nunca tenantId fixo, pra
-- aplicar corretamente em qualquer tenant que já tenha esse pipeline, sem
-- jamais tocar solar/myfamily/particular (a migration de 12/08
-- --site_packages-- não fez esse cuidado com `space`, e por isso Checkout
-- iniciado/Teste 7 dias hoje existem também em pipelines de outros Spaces;
-- ver comentário no fim deste arquivo — não corrigido aqui de propósito).
--
-- Idempotente: toda query usa um WHERE que só bate enquanto a mudança
-- ainda não foi aplicada (rename por nome antigo, insert com id
-- determinístico + ON CONFLICT DO NOTHING, mesmo padrão de
-- 20260812163000_site_packages), então rodar esta migration 2x não
-- duplica nem falha.

-- 1) "Comercial" → "Prospecção" (só o(s) pipeline(s) default de marketing).
UPDATE "Pipeline"
SET "name" = 'Prospecção'
WHERE "space" = 'marketing'
  AND "name" = 'Comercial'
  AND "isDefault" = true;

-- 2) "Contato" → "Abordagem" — mesmo id, mesma categoria CONTACTED.
UPDATE "PipelineStage" ps
SET "name" = 'Abordagem', "slug" = 'abordagem'
FROM "Pipeline" p
WHERE ps."pipelineId" = p."id"
  AND p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  AND ps."slug" = 'contato';

-- 3) "Negociação" (atual) → "Renegociação" — MESMO id, mesma categoria
-- NEGOTIATION. Esta é a etapa que sempre significou "negociar a proposta
-- já enviada" (vinha depois de Proposta Enviada); na ordem nova esse
-- significado corresponde exatamente a "Renegociação". Precisa rodar
-- ANTES dos inserts do passo 4 pra liberar o slug "negociacao" pra etapa
-- nova (pré-proposta).
--
-- O `NOT EXISTS` é essencial pra idempotência, não cosmético: depois que
-- o passo 4 insere a etapa NOVA "Negociação" (mesmo slug/categoria que a
-- linha original tinha), rodar esta migration de novo sem essa guarda
-- tentaria renomear a etapa nova também — ela também bate
-- slug='negociacao' AND category='NEGOTIATION' — e colidiria com o
-- @@unique([pipelineId, slug]) contra a "Renegociação" já existente
-- (confirmado rodando a migration 2x antes de fechar este arquivo).
UPDATE "PipelineStage" ps
SET "name" = 'Renegociação', "slug" = 'renegociacao'
FROM "Pipeline" p
WHERE ps."pipelineId" = p."id"
  AND p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  AND ps."slug" = 'negociacao'
  AND ps."category" = 'NEGOTIATION'
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" ps2
    WHERE ps2."pipelineId" = ps."pipelineId" AND ps2."slug" = 'renegociacao'
  );

-- 4) Duas etapas novas — nascem SEM histórico (id novo). Categoria
-- reaproveitada (decisão aprovada): Qualificação=DIAGNOSIS, Negociação
-- (pré-proposta)=NEGOTIATION. Mesmo padrão de id determinístico da
-- migration de 12/08 (md5 do id do pipeline + um sufixo fixo) — garante
-- idempotência (ON CONFLICT DO NOTHING) e roda uma vez por tenant sem
-- precisar saber tenantId de antemão.
--
-- O `NOT EXISTS` por slug (não só o `ON CONFLICT` por id) é necessário
-- pelo mesmo motivo do passo 3: um pipeline pode ter chegado no formato
-- "Prospecção" (space+name+isDefault batendo) por um caminho DIFERENTE
-- desta migration — ex.: `getDefaultPipeline`/`createPipeline` já semeiam
-- Qualificação/Negociação/Renegociação direto (com id do Prisma, não o
-- md5 determinístico daqui) pra qualquer tenant novo a partir desta fase.
-- Sem a guarda, `ON CONFLICT ("id")` não suprime nada (o id calculado
-- aqui é genuinamente outro), e o INSERT quebra no unique
-- (pipelineId, slug) contra a linha que já existe com id diferente
-- (reproduzido em CI: outro teste cria o tenant via `getDefaultPipeline`
-- antes deste arquivo rodar `runMigration`, mesmo Postgres compartilhado).
INSERT INTO "PipelineStage"
  ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
  'stg_' || substr(md5(p."id" || ':qualificacao'), 1, 24),
  p."id",
  'Qualificação',
  'qualificacao',
  '#2dd4bf',
  'DIAGNOSIS',
  3,
  false,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" existing
    WHERE existing."pipelineId" = p."id" AND existing."slug" = 'qualificacao'
  )
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PipelineStage"
  ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
  'stg_' || substr(md5(p."id" || ':negociacao_pre_proposta'), 1, 24),
  p."id",
  'Negociação',
  'negociacao',
  '#fdba74',
  'NEGOTIATION',
  4,
  false,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" existing
    WHERE existing."pipelineId" = p."id" AND existing."slug" = 'negociacao'
  )
ON CONFLICT ("id") DO NOTHING;

-- 5) Reordena as 9 etapas na sequência final aprovada. Roda por último,
-- depois que todos os slugs finais já existem (renomeados ou recém-
-- -inseridos) — idempotente (reatribuir o mesmo order não muda nada).
UPDATE "PipelineStage" ps
SET "order" = new_order.ord
FROM (VALUES
  ('novo_lead', 0),
  ('abordagem', 1),
  ('diagnostico', 2),
  ('qualificacao', 3),
  ('negociacao', 4),
  ('proposta_enviada', 5),
  ('renegociacao', 6),
  ('fechado', 7),
  ('perdido', 8)
) AS new_order(slug, ord)
WHERE ps."slug" = new_order.slug
  AND ps."pipelineId" IN (
    SELECT "id" FROM "Pipeline"
    WHERE "space" = 'marketing' AND "name" = 'Prospecção' AND "isDefault" = true
  );

-- 6) Pipeline "Aquisição Digital" — novo, isDefault=false (Prospecção
-- continua sendo o pipeline padrão do Space). Id determinístico derivado
-- do id do pipeline Prospecção correspondente — permite referenciar sem
-- lookup nos passos seguintes, um por tenant, sem tenantId fixo.
INSERT INTO "Pipeline"
  ("id", "tenantId", "space", "name", "isDefault", "order", "active", "createdAt", "updatedAt")
SELECT
  'pipe_' || substr(md5(p."id" || ':aquisicao_digital'), 1, 24),
  p."tenantId",
  p."space",
  'Aquisição Digital',
  false,
  p."order" + 1,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
ON CONFLICT ("id") DO NOTHING;

-- 7) Reaponta (não recria) "Checkout iniciado"/"Teste 7 dias" pro pipeline
-- novo — MESMO id de PipelineStage preservado, então qualquer Deal.stageId
-- que já apontava pra "teste_7_dias" continua válido sem tocar. Idempotente
-- por construção: depois de rodar uma vez, o JOIN abaixo (via
-- p.name='Prospecção') não encontra mais essas 2 linhas, porque o
-- pipelineId delas já não é mais o de Prospecção.
UPDATE "PipelineStage" ps
SET "pipelineId" = 'pipe_' || substr(md5(p."id" || ':aquisicao_digital'), 1, 24),
    "order" = CASE ps."slug"
      WHEN 'checkout_iniciado' THEN 0
      WHEN 'teste_7_dias' THEN 1
    END
FROM "Pipeline" p
WHERE ps."pipelineId" = p."id"
  AND p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  AND ps."slug" IN ('checkout_iniciado', 'teste_7_dias');

-- 8) Corrige Deal.pipelineId dos Deals cujo stageId é uma das 2 etapas
-- movidas — sem isso, o Deal ficaria com pipelineId de Prospecção mas
-- stageId de uma etapa que já pertence a Aquisição Digital. position,
-- wonAt, lostAt, stageId e stage (categoria) NUNCA são tocados aqui.
UPDATE "Deal" d
SET "pipelineId" = ps."pipelineId"
FROM "PipelineStage" ps
WHERE d."stageId" = ps."id"
  AND ps."slug" IN ('checkout_iniciado', 'teste_7_dias')
  AND d."pipelineId" IS DISTINCT FROM ps."pipelineId";

-- Débito técnico registrado, NÃO corrigido nesta migration (fora de
-- escopo, decisão explícita): a migration 20260812163000_site_packages
-- inseriu Checkout iniciado/Teste 7 dias em TODO pipeline default
-- existente naquela data, sem filtrar por `space` — então Spaces como
-- solar/myfamily/particular podem ter essas 2 etapas hoje, mesmo nunca
-- usando Site Packages. Não sabemos se algum Deal real já usou essas
-- etapas fora de marketing; limpar isso exige auditoria própria, feita
-- num PR futuro dedicado, nunca como efeito colateral deste.
