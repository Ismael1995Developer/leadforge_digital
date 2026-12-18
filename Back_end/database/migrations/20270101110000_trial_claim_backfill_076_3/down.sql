-- Reversão manual da Feature-076.3. Não é executada pelo `migrate deploy`.
--
-- Sem a tabela, o código da 076.3 não sobe (o Prisma a consulta): reverta o
-- código antes. Os registros (`SaasTrialClaim`) ficam; só a marca sai, e o
-- backfill a regrava.
BEGIN;

DROP TABLE IF EXISTS "SaasTrialClaimBackfill";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20270101110000_trial_claim_backfill_076_3';

COMMIT;
