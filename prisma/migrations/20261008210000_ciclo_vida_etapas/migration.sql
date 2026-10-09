-- Ciclo de vida do cliente SaaS (PR 4A): o pipeline "Aquisição Digital"
-- (migration 20260831135730) já tem "Checkout iniciado" e "Teste 7 dias";
-- ganha as 6 etapas que espelham o estado derivado do cliente. Só DADO —
-- nenhuma coluna, tabela ou enum muda.
--
-- Mesmo padrão das migrations de pipeline anteriores: id determinístico por
-- md5 + ON CONFLICT DO NOTHING, e um NOT EXISTS por slug (o unique é
-- [pipelineId, slug]) — rodar 2x não duplica nem falha, e uma etapa com o
-- mesmo slug criada à mão não é sobrescrita.
--
-- Escopo: só o pipeline que já tem a etapa "teste_7_dias" e se chama
-- "Aquisição Digital", no space marketing (onde roda a cobrança
-- sincronizada do produto). Os mesmos dados estão em
-- src/lib/ciclo-vida/types.ts (LIFECYCLE_PIPELINE_STAGES).
--
-- Categoria: cliente pagante (ativo, carência, somente leitura, suspenso) é
-- negócio ganho (WON); assinatura encerrada é perdido (LOST); aguardando
-- pagamento ainda é negociação. Só o servidor move negócios para estas
-- etapas (lib/ciclo-vida/crm-guard.ts).

INSERT INTO "PipelineStage"
  ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
  'stg_' || substr(md5(p."id" || ':' || s.slug), 1, 24),
  p."id",
  s.name,
  s.slug,
  s.color,
  s.category::"DealStage",
  s.ord,
  false,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Pipeline" p
CROSS JOIN (VALUES
  ('Aguardando pagamento', 'aguardando_pagamento', '#f59e0b', 'NEGOTIATION', 2),
  ('Ativo', 'ativo', '#10b981', 'WON', 3),
  ('Carência', 'carencia', '#facc15', 'WON', 4),
  ('Somente leitura', 'somente_leitura', '#fb923c', 'WON', 5),
  ('Suspenso', 'suspenso', '#ef4444', 'WON', 6),
  ('Cancelado', 'cancelado', '#64748b', 'LOST', 7)
) AS s(name, slug, color, category, ord)
WHERE p."space" = 'marketing'
  AND p."name" = 'Aquisição Digital'
  AND EXISTS (
    SELECT 1 FROM "PipelineStage" t
    WHERE t."pipelineId" = p."id" AND t."slug" = 'teste_7_dias'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" e
    WHERE e."pipelineId" = p."id" AND e."slug" = s.slug
  )
ON CONFLICT ("id") DO NOTHING;
