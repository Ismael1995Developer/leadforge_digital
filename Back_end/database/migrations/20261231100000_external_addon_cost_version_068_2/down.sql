-- Reversão manual da Feature-068.2 (E1). Não é executada pelo `migrate deploy`.
--
-- PRESERVA os dados financeiros: as vigências de custo NÃO são apagadas. A
-- tabela sai do schema da aplicação e vai, inteira, para o schema
-- "rollback_archive", com um nome ÚNICO por reversão
-- ("ExternalAddonCostVersion_068_2_e1_<UTC>", informado no NOTICE), sem FK, sem
-- trigger e com a coluna "archivedAt" (instante da reversão).
--
-- Reversões sucessivas funcionam: cada uma gera o seu arquivo; os índices
-- auxiliares saem e a chave primária é renomeada, para não colidir no schema.
-- Reaplicar a migration cria uma tabela nova, só com BASELINE. Para trazer o
-- histórico arquivado de volta, ver restore-archive.sql nesta pasta.
BEGIN;

DROP TRIGGER IF EXISTS external_addon_cost_version_guard ON "ExternalAddonCostVersion";
DROP FUNCTION IF EXISTS external_addon_cost_version_guard();

ALTER TABLE "ExternalAddonCostVersion"
  DROP CONSTRAINT IF EXISTS "ExternalAddonCostVersion_externalAddonId_tenantId_space_fkey";
DROP INDEX IF EXISTS "ExternalAddonCostVersion_open_key";
DROP INDEX IF EXISTS "ExternalAddonCostVersion_tenantId_space_externalAddonId_eff_idx";

-- O enum é desta migration: a coluna arquivada vira texto para o tipo sair.
ALTER TABLE "ExternalAddonCostVersion"
  ALTER COLUMN "source" TYPE TEXT USING "source"::TEXT,
  ALTER COLUMN "costBillingMode" TYPE TEXT USING "costBillingMode"::TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3) NOT NULL
    DEFAULT (now() AT TIME ZONE 'UTC')::timestamp(3);

CREATE SCHEMA IF NOT EXISTS "rollback_archive";

DO $$
DECLARE
  archive TEXT := 'ExternalAddonCostVersion_068_2_e1_'
    || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISSMS');
BEGIN
  EXECUTE format(
    'ALTER TABLE %I RENAME CONSTRAINT %I TO %I',
    'ExternalAddonCostVersion', 'ExternalAddonCostVersion_pkey', archive || '_pkey'
  );
  EXECUTE format('ALTER TABLE %I RENAME TO %I', 'ExternalAddonCostVersion', archive);
  EXECUTE format('ALTER TABLE %I SET SCHEMA %I', archive, 'rollback_archive');
  RAISE NOTICE 'Vigências de custo arquivadas em rollback_archive.%', archive;
END
$$;

DROP TYPE IF EXISTS "ExternalAddonCostVersionSource";
DROP INDEX IF EXISTS "ExternalAddon_id_tenantId_space_key";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261231100000_external_addon_cost_version_068_2';

COMMIT;
