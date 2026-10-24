-- Um grupo da conta Postiz não pode ser atribuído simultaneamente a dois
-- clientes. O índice é parcial para preservar os IDs das demais plataformas e
-- permitir reusar um grupo depois de um soft delete explícito.
CREATE UNIQUE INDEX "ClientIntegration_postiz_group_key"
ON "ClientIntegration" ("externalId")
WHERE "platform" = 'POSTIZ'
  AND "externalId" IS NOT NULL
  AND "deletedAt" IS NULL;
