-- Combos Site: substitui "page" (string livre, um valor só) por "placements"
-- (SitePackagePlacement[], multi-valor) — desacopla ONDE o pacote aparece
-- publicamente de `category` (organização comercial) e permite o mesmo
-- pacote aparecer em mais de uma página (ex.: WhatsApp IA + Home). 100%
-- aditivo até o DROP final: adiciona a coluna nova, faz backfill 1:1 a
-- partir do valor de `page` já existente em produção, só então remove a
-- coluna antiga — nenhum registro perde a exibição que já tinha.

-- CreateEnum
CREATE TYPE "SitePackagePlacement" AS ENUM ('WHATSAPP_AI', 'PACKAGES', 'HOME');

-- AlterTable: adiciona a coluna nova (default vazio, depois preenchida pelo backfill)
ALTER TABLE "SitePackage" ADD COLUMN "placements" "SitePackagePlacement"[] NOT NULL DEFAULT '{}';

-- Backfill: mapeia os 2 valores de `page` usados até aqui (seed
-- 20260812170000_site_packages_seed) — qualquer outro valor (não deveria
-- existir ainda) fica com placements vazio em vez de quebrar a migration;
-- o pacote só some do site até alguém marcar a exibição dele no painel.
UPDATE "SitePackage" SET "placements" = ARRAY['WHATSAPP_AI']::"SitePackagePlacement"[] WHERE "page" = 'crm-whatsapp-ia';
UPDATE "SitePackage" SET "placements" = ARRAY['PACKAGES']::"SitePackagePlacement"[] WHERE "page" = 'pacotes';

-- DropIndex
DROP INDEX IF EXISTS "SitePackage_tenantId_space_page_active_sortOrder_idx";

-- AlterTable: remove a coluna antiga só depois do backfill acima
ALTER TABLE "SitePackage" DROP COLUMN "page";

-- CreateIndex
CREATE INDEX "SitePackage_tenantId_space_active_sortOrder_idx" ON "SitePackage"("tenantId", "space", "active", "sortOrder");

-- CreateIndex
CREATE INDEX "SitePackage_placements_idx" ON "SitePackage" USING GIN ("placements");
