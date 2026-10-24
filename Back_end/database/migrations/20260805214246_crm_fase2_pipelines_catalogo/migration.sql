-- CRM Fase 2 (Kanban configurável + catálogo de tags/objeções/motivos de
-- perda). 100% aditivo: nenhuma coluna existente muda de tipo/obrigatoriedade.
-- `Deal.stage` (enum) é preservado e passa a ser um espelho DERIVADO da
-- categoria da PipelineStage atual — lib/dashboard/radar.ts e
-- lib/comercial/follow-up.ts continuam lendo esse campo sem alteração.

-- CreateEnum
CREATE TYPE "CrmCatalogKind" AS ENUM ('TAG', 'OBJECTION', 'LOSS_REASON');

-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "lossReasonId" TEXT,
ADD COLUMN     "objectionId" TEXT,
ADD COLUMN     "pipelineId" TEXT,
ADD COLUMN     "stageId" TEXT,
ADD COLUMN     "tagNames" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "Pipeline" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pipeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PipelineStage" (
    "id" TEXT NOT NULL,
    "pipelineId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "color" TEXT,
    "category" "DealStage" NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isInitial" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "defaultProbability" INTEGER,
    "maxDays" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PipelineStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmCatalogItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "kind" "CrmCatalogKind" NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "color" TEXT,
    "description" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmCatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Pipeline_tenantId_space_active_order_idx" ON "Pipeline"("tenantId", "space", "active", "order");

-- CreateIndex
CREATE INDEX "PipelineStage_pipelineId_active_order_idx" ON "PipelineStage"("pipelineId", "active", "order");

-- CreateIndex
CREATE UNIQUE INDEX "PipelineStage_pipelineId_slug_key" ON "PipelineStage"("pipelineId", "slug");

-- CreateIndex
CREATE INDEX "CrmCatalogItem_tenantId_space_kind_active_order_idx" ON "CrmCatalogItem"("tenantId", "space", "kind", "active", "order");

-- CreateIndex
CREATE UNIQUE INDEX "CrmCatalogItem_tenantId_space_kind_slug_key" ON "CrmCatalogItem"("tenantId", "space", "kind", "slug");

-- CreateIndex
CREATE INDEX "Deal_pipelineId_stageId_position_idx" ON "Deal"("pipelineId", "stageId", "position");

-- CreateIndex
CREATE INDEX "Deal_tagNames_idx" ON "Deal" USING GIN ("tagNames");

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "PipelineStage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineStage" ADD CONSTRAINT "PipelineStage_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: um pipeline "Comercial" (padrão) por (tenantId, space) que já
-- tem negócio — mesmo padrão determinístico de id usado na migration de
-- WaDepartment (md5 do que identifica a linha, sem depender do cuid() do
-- client, que só existe em runtime Node).
INSERT INTO "Pipeline" ("id", "tenantId", "space", "name", "isDefault", "order", "active", "createdAt", "updatedAt")
SELECT DISTINCT
    'pipe_' || substr(md5(d."tenantId" || ':' || d."space" || ':default'), 1, 24),
    d."tenantId",
    d."space",
    'Comercial',
    true,
    0,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Deal" d
ON CONFLICT ("id") DO NOTHING;

-- Backfill: as 7 etapas de sempre (DEAL_STAGES/DEAL_STAGE_LABELS) viram as
-- etapas do pipeline padrão — mesmos nomes, mesma ordem. `category` é o
-- próprio valor: a etapa nasce representando exatamente o balde que já
-- representava como enum.
INSERT INTO "PipelineStage" ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
SELECT
    'stg_' || substr(md5(p."id" || ':' || s.slug), 1, 24),
    p."id",
    s.name,
    s.slug,
    s.color,
    s.category::"DealStage",
    s.ord,
    s.ord = 0,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Pipeline" p
CROSS JOIN (VALUES
    ('Novo Lead', 'novo_lead', '#f97316', 'NEW_LEAD', 0),
    ('Contato', 'contato', '#38bdf8', 'CONTACTED', 1),
    ('Diagnóstico', 'diagnostico', '#a78bfa', 'DIAGNOSIS', 2),
    ('Proposta Enviada', 'proposta_enviada', '#fbbf24', 'PROPOSAL_SENT', 3),
    ('Negociação', 'negociacao', '#fb923c', 'NEGOTIATION', 4),
    ('Fechado', 'fechado', '#34d399', 'WON', 5),
    ('Perdido', 'perdido', '#f87171', 'LOST', 6)
) AS s(name, slug, color, category, ord)
WHERE p."isDefault" = true
ON CONFLICT ("id") DO NOTHING;

-- Backfill: liga cada Deal existente à etapa do pipeline padrão do seu
-- próprio espaço cuja `category` bate com o `stage` que ele já tinha —
-- nenhum negócio muda de coluna visualmente.
UPDATE "Deal" d
SET "pipelineId" = p."id",
    "stageId" = ps."id"
FROM "Pipeline" p, "PipelineStage" ps
WHERE ps."pipelineId" = p."id"
    AND ps."category" = d."stage"
    AND p."tenantId" = d."tenantId" AND p."space" = d."space" AND p."isDefault" = true
    AND d."pipelineId" IS NULL;

-- Seed: catálogo inicial de objeções e motivos de perda (exemplos do próprio
-- briefing comercial) + 2 tags de uso universal — editável/apagável depois
-- em Configurações > CRM. Mesma âncora (tenantId, space) dos pipelines
-- recém-criados.
INSERT INTO "CrmCatalogItem" ("id", "tenantId", "space", "kind", "name", "slug", "order", "active", "createdAt", "updatedAt")
SELECT
    'cat_' || substr(md5(p."tenantId" || ':' || p."space" || ':' || c.kind || ':' || c.slug), 1, 24),
    p."tenantId",
    p."space",
    c.kind::"CrmCatalogKind",
    c.name,
    c.slug,
    c.ord,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "tenantId", "space" FROM "Pipeline" WHERE "isDefault" = true) p
CROSS JOIN (VALUES
    ('OBJECTION', 'Preço', 'preco', 0),
    ('OBJECTION', 'Sem orçamento', 'sem_orcamento', 1),
    ('OBJECTION', 'Sem prioridade', 'sem_prioridade', 2),
    ('OBJECTION', 'Já possui fornecedor', 'ja_possui_fornecedor', 3),
    ('OBJECTION', 'Precisa falar com sócio', 'precisa_falar_com_socio', 4),
    ('OBJECTION', 'Sem retorno', 'sem_retorno', 5),
    ('LOSS_REASON', 'Preço', 'preco', 0),
    ('LOSS_REASON', 'Concorrente', 'concorrente', 1),
    ('LOSS_REASON', 'Sem orçamento', 'sem_orcamento', 2),
    ('LOSS_REASON', 'Sem retorno', 'sem_retorno', 3),
    ('LOSS_REASON', 'Projeto adiado', 'projeto_adiado', 4),
    ('LOSS_REASON', 'Não possui perfil', 'nao_possui_perfil', 5),
    ('TAG', 'Prioridade', 'prioridade', 0),
    ('TAG', 'Indicação', 'indicacao', 1)
) AS c(kind, name, slug, ord)
ON CONFLICT ("id") DO NOTHING;

