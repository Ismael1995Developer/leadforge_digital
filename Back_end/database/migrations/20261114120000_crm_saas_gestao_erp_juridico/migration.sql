-- Feature-018.1 — CRMs "SaaS Gestão" e "ERP Jurídico" no seletor do CRM da
-- agência, e a ligação de um negócio com a organização SaaS que ele acompanha.
--
-- Aditiva: coluna nula, FK, índice parcial único e duas pipelines novas. Nenhum
-- Deal, Pipeline ou PipelineStage existente muda. Mesmo padrão da migration
-- 20260831135730 (Aquisição Digital): escopo space='marketing', tenant herdado
-- da pipeline "Prospecção" padrão, ids determinísticos e ON CONFLICT DO NOTHING,
-- então rodar de novo não duplica nada. Banco sem "Prospecção" (teste, dev
-- novo) não recebe as pipelines; a 018.2 as garante por código.
--
-- Os slugs das etapas têm prefixo (saas_/erpj_) de propósito: a resolução de
-- etapa por slug (`findUniqueActiveStageBySlug`) falha fechado quando o mesmo
-- slug existe em duas pipelines ativas do espaço.

-- 1) Deal.saasOrganizationId — organização acompanhada pelo negócio.
ALTER TABLE "Deal" ADD COLUMN "saasOrganizationId" TEXT;

ALTER TABLE "Deal"
  ADD CONSTRAINT "Deal_saasOrganizationId_fkey"
  FOREIGN KEY ("saasOrganizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- No máximo um negócio por organização (idempotência do sincronizador).
CREATE UNIQUE INDEX "Deal_tenantId_space_saasOrganizationId_key"
  ON "Deal"("tenantId", "space", "saasOrganizationId")
  WHERE "saasOrganizationId" IS NOT NULL;

-- 2) Pipelines. `order` logo depois de "Aquisição Digital" (Prospecção + 1).
INSERT INTO "Pipeline"
  ("id", "tenantId", "space", "name", "isDefault", "order", "active", "createdAt", "updatedAt")
SELECT
  'pipe_' || substr(md5(p."id" || ':saas_gestao'), 1, 24),
  p."tenantId", p."space", 'SaaS Gestão', false, p."order" + 2, true,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "Pipeline"
  ("id", "tenantId", "space", "name", "isDefault", "order", "active", "createdAt", "updatedAt")
SELECT
  'pipe_' || substr(md5(p."id" || ':erp_juridico'), 1, 24),
  p."tenantId", p."space", 'ERP Jurídico', false, p."order" + 3, true,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
ON CONFLICT ("id") DO NOTHING;

-- 3) Etapas. A categoria é o "balde" semântico (DealStage), como nas demais
-- pipelines. SaaS Gestão: etapa é projeção do estado da organização.
INSERT INTO "PipelineStage"
  ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
  'stg_' || substr(md5(sp."id" || ':' || s."slug"), 1, 24),
  sp."id", s."name", s."slug", s."color", s."category"::"DealStage", s."ord", s."ord" = 0, true,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" sp
CROSS JOIN (VALUES
  (0, 'Cadastro',    'saas_cadastro',   '#f97316', 'NEW_LEAD'),
  (1, 'Free ativo',  'saas_free_ativo', '#38bdf8', 'CONTACTED'),
  (2, 'Plus',        'saas_plus',       '#2dd4bf', 'WON'),
  (3, 'Premium',     'saas_premium',    '#34d399', 'WON'),
  (4, 'Em risco',    'saas_em_risco',   '#fbbf24', 'NEGOTIATION'),
  (5, 'Cancelada',   'saas_cancelada',  '#f87171', 'LOST')
) AS s("ord", "name", "slug", "color", "category")
WHERE sp."space" = 'marketing' AND sp."name" = 'SaaS Gestão'
  AND sp."id" IN (
    SELECT 'pipe_' || substr(md5(p."id" || ':saas_gestao'), 1, 24)
    FROM "Pipeline" p
    WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  )
ON CONFLICT ("id") DO NOTHING;

-- ERP Jurídico: funil comercial do produto (vendas manuais).
INSERT INTO "PipelineStage"
  ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
  'stg_' || substr(md5(ep."id" || ':' || s."slug"), 1, 24),
  ep."id", s."name", s."slug", s."color", s."category"::"DealStage", s."ord", s."ord" = 0, true,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" ep
CROSS JOIN (VALUES
  (0, 'Novo Lead',     'erpj_novo_lead',    '#f97316', 'NEW_LEAD'),
  (1, 'Contato',       'erpj_contato',      '#38bdf8', 'CONTACTED'),
  (2, 'Demonstração',  'erpj_demonstracao', '#a78bfa', 'DIAGNOSIS'),
  (3, 'Proposta',      'erpj_proposta',     '#fbbf24', 'PROPOSAL_SENT'),
  (4, 'Negociação',    'erpj_negociacao',   '#fdba74', 'NEGOTIATION'),
  (5, 'Fechado',       'erpj_fechado',      '#34d399', 'WON'),
  (6, 'Perdido',       'erpj_perdido',      '#f87171', 'LOST')
) AS s("ord", "name", "slug", "color", "category")
WHERE ep."space" = 'marketing' AND ep."name" = 'ERP Jurídico'
  AND ep."id" IN (
    SELECT 'pipe_' || substr(md5(p."id" || ':erp_juridico'), 1, 24)
    FROM "Pipeline" p
    WHERE p."space" = 'marketing' AND p."name" = 'Prospecção' AND p."isDefault" = true
  )
ON CONFLICT ("id") DO NOTHING;
