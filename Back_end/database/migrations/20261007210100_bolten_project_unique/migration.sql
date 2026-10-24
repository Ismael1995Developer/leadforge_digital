-- Um projeto Bolten não pode pertencer a dois clientes ao mesmo tempo. Índice
-- parcial, como o da Postiz: não afeta as demais plataformas e libera o
-- projeto quando o vínculo é removido (soft delete). Um vínculo ativo por
-- cliente já é garantido pelo unique (clientId, platform).
CREATE UNIQUE INDEX "ClientIntegration_bolten_project_key"
ON "ClientIntegration" ("externalId")
WHERE "platform" = 'BOLTEN'
  AND "externalId" IS NOT NULL
  AND "deletedAt" IS NULL;
