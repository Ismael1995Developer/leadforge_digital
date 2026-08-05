-- Departamentos configuráveis. "Fila" continua sendo o mesmo campo:
-- WaInboxConversation.department (String) não muda — WaDepartment.slug
-- só passa a ser a fonte de verdade de quais valores são válidos, com
-- metadado (nome, cor, ícone, ordem) por cima. Migração aditiva:
-- WaInboxSettings.departments não é removida, fica vestigial.

-- CreateTable
CREATE TABLE "WaDepartment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "icon" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaDepartment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WaDepartment_tenantId_space_active_order_idx" ON "WaDepartment"("tenantId", "space", "active", "order");

-- CreateIndex
CREATE UNIQUE INDEX "WaDepartment_tenantId_space_slug_key" ON "WaDepartment"("tenantId", "space", "slug");

-- Backfill: um WaDepartment por item de WaInboxSettings.departments.
-- order = posição no array (0-based); isDefault = primeiro item.
INSERT INTO "WaDepartment" (
    "id", "tenantId", "space", "name", "slug", "order", "active", "isDefault",
    "createdAt", "updatedAt"
)
SELECT
    'dept_' || substr(md5(s."tenantId" || ':' || s."space" || ':' || t."slug"), 1, 24),
    s."tenantId",
    s."space",
    CASE t."slug"
        WHEN 'comercial' THEN 'Comercial'
        WHEN 'suporte' THEN 'Suporte'
        WHEN 'financeiro' THEN 'Financeiro'
        ELSE initcap(replace(t."slug", '_', ' '))
    END,
    t."slug",
    t."ord" - 1,
    true,
    t."ord" = 1,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "WaInboxSettings" s,
    unnest(s."departments") WITH ORDINALITY AS t("slug", "ord")
WHERE s."departments" IS NOT NULL
ON CONFLICT ("tenantId", "space", "slug") DO NOTHING;
