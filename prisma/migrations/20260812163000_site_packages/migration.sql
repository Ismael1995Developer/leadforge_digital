-- Combos Site: pacotes públicos administráveis (nova aba "Combos Site" em
-- Comercial) + extensão do Deal para checkout/trial do site + 2 novas etapas
-- de pipeline. 100% aditivo: nenhuma coluna existente muda de tipo/obrigatoriedade.
-- Migration escrita à mão (sandbox sem acesso de superuser ao Postgres local
-- pra rodar `prisma migrate dev`) seguindo o padrão de
-- 20260805214246_crm_fase2_pipelines_catalogo (ids determinísticos via md5,
-- ON CONFLICT DO NOTHING) e 20260812152500_prova_social_stats (singleton simples).

-- CreateEnum
CREATE TYPE "SitePackageCategory" AS ENUM ('WHATSAPP_IA', 'PACOTES_DIGITAIS');

-- CreateEnum
CREATE TYPE "SitePackageBillingPeriod" AS ENUM ('MONTHLY', 'YEARLY', 'ONE_TIME');

-- CreateEnum
CREATE TYPE "SitePackageCtaType" AS ENUM ('MERCADO_PAGO', 'TRIAL', 'PROPOSAL', 'CUSTOM_URL');

-- CreateTable
CREATE TABLE "SitePackage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "category" "SitePackageCategory" NOT NULL,
    "page" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "shortDescription" TEXT,
    "commercialDescription" TEXT,
    "comboId" TEXT,
    "useComboPrice" BOOLEAN NOT NULL DEFAULT false,
    "priceOverride" DECIMAL(10,2),
    "pricePeriod" "SitePackageBillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    "pricePerUser" DECIMAL(10,2),
    "minUsers" INTEGER,
    "priceNote" TEXT,
    "badge" TEXT,
    "highlighted" BOOLEAN NOT NULL DEFAULT false,
    "ctaLabel" TEXT NOT NULL,
    "ctaType" "SitePackageCtaType" NOT NULL DEFAULT 'PROPOSAL',
    "destinationUrl" TEXT,
    "trialDays" INTEGER,
    "benefits" JSONB,
    "tools" JSONB,
    "composition" JSONB,
    "additionalText" TEXT,
    "promoStartsAt" TIMESTAMP(3),
    "promoEndsAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "SitePackage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SitePackage_tenantId_space_slug_key" ON "SitePackage"("tenantId", "space", "slug");

-- CreateIndex
CREATE INDEX "SitePackage_tenantId_space_page_active_sortOrder_idx" ON "SitePackage"("tenantId", "space", "page", "active", "sortOrder");

-- CreateIndex
CREATE INDEX "SitePackage_comboId_idx" ON "SitePackage"("comboId");

-- AddForeignKey
ALTER TABLE "SitePackage" ADD CONSTRAINT "SitePackage_comboId_fkey" FOREIGN KEY ("comboId") REFERENCES "Combo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: Deal ganha origem de pacote/combo + UTMs + trial + metadata livre
ALTER TABLE "Deal" ADD COLUMN     "sitePackageId" TEXT,
ADD COLUMN     "comboId" TEXT,
ADD COLUMN     "utmSource" TEXT,
ADD COLUMN     "utmMedium" TEXT,
ADD COLUMN     "utmCampaign" TEXT,
ADD COLUMN     "utmContent" TEXT,
ADD COLUMN     "utmTerm" TEXT,
ADD COLUMN     "trialStartedAt" TIMESTAMP(3),
ADD COLUMN     "trialEndsAt" TIMESTAMP(3),
ADD COLUMN     "metadata" JSONB;

-- CreateIndex
CREATE INDEX "Deal_sitePackageId_idx" ON "Deal"("sitePackageId");

-- CreateIndex
CREATE INDEX "Deal_trialEndsAt_idx" ON "Deal"("trialEndsAt");

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_sitePackageId_fkey" FOREIGN KEY ("sitePackageId") REFERENCES "SitePackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_comboId_fkey" FOREIGN KEY ("comboId") REFERENCES "Combo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: 2 etapas novas ao FINAL de cada pipeline padrão já existente
-- (order 7 e 8) — NÃO reordena as 7 etapas atuais (nenhum negócio existente
-- muda de coluna visualmente). category=NEGOTIATION porque nenhuma das duas
-- é WON/LOST de fato: "Checkout iniciado" só vira WON quando o webhook do
-- Mercado Pago aprova; "Teste 7 dias" só vira WON numa conversão manual (ou
-- futura integração) — ver lib/pagamentos/webhook e a nota em
-- lib/sitePackages sobre o fluxo LeadForge Flow ser externo a este repositório.
INSERT INTO "PipelineStage" ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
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
    ('Checkout iniciado', 'checkout_iniciado', '#fb7185', 'NEGOTIATION', 7),
    ('Teste 7 dias', 'teste_7_dias', '#22d3ee', 'NEGOTIATION', 8)
) AS s(name, slug, color, category, ord)
WHERE p."isDefault" = true
ON CONFLICT ("id") DO NOTHING;
