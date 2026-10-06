-- Chave de identidade da Prospecção no CRM: ID do lugar no Google Maps da
-- empresa que virou cliente. Coluna nova e opcional — nenhum dado existente
-- é alterado além do preenchimento abaixo.
ALTER TABLE "Client" ADD COLUMN "googleMapsPlaceId" TEXT;

CREATE INDEX "Client_tenantId_space_googleMapsPlaceId_idx" ON "Client"("tenantId", "space", "googleMapsPlaceId");

-- Preenche a partir das importações já feitas: a empresa convertida guarda o
-- cliente em "convertedClientId" e o ID do lugar em "externalId". Só o
-- feature id do Maps (0x…:0x…) — o fallback de URL inteira não é estável.
-- Se mais de uma empresa virou o mesmo cliente, qualquer uma serve.
UPDATE "Client" c
SET "googleMapsPlaceId" = pc."externalId"
FROM "ProspectCompany" pc
WHERE pc."convertedClientId" = c."id"
  AND pc."tenantId" = c."tenantId"
  AND pc."space" = c."space"
  AND pc."source" = 'GOOGLE_MAPS_SCRAPER'
  AND pc."externalId" ~ '^0x[0-9a-fA-F]+:0x[0-9a-fA-F]+$'
  AND c."googleMapsPlaceId" IS NULL;
