-- Reversão manual da Feature-076.2. Não é executada pelo `migrate deploy`.
--
-- Só reverte enquanto nada depende das estruturas novas. ABORTA, sem mexer
-- em nada, se existir:
-- * conta sem senha ("hasPassword" = false): perderia o único acesso;
-- * identidade externa vinculada: a pessoa perderia esse método de entrada;
-- * registro de teste por identidade do provedor ("kind" = 'provider'): não
--   dá para refazer a partir de outra tabela.
-- Registros por e-mail ("kind" = 'email') saem: o backfill
-- (scripts/backfill-trial-claims.ts) os refaz a partir das concessões.
-- Tickets sociais são efêmeros (no máximo 10 min) e saem junto.
-- Reverta antes a 076.3 (20270101110000_trial_claim_backfill_076_3/down.sql):
-- a checagem abaixo recusa enquanto a marca do backfill existir.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "hasPassword" = false) THEN
    RAISE EXCEPTION 'Reversão 076.2 recusada: há conta sem senha (hasPassword = false).';
  END IF;
  IF EXISTS (SELECT 1 FROM "UserIdentity") THEN
    RAISE EXCEPTION 'Reversão 076.2 recusada: há identidade externa vinculada.';
  END IF;
  IF to_regclass('"SaasTrialClaimBackfill"') IS NOT NULL THEN
    RAISE EXCEPTION 'Reversão 076.2 recusada: reverta antes a 076.3 (SaasTrialClaimBackfill).';
  END IF;
  IF EXISTS (SELECT 1 FROM "SaasTrialClaim" WHERE "kind" = 'provider') THEN
    RAISE EXCEPTION 'Reversão 076.2 recusada: há registro de teste por identidade do provedor.';
  END IF;
END
$$;

DROP TABLE IF EXISTS "SocialAuthTicket";
DROP TABLE IF EXISTS "UserIdentity";
DROP TABLE IF EXISTS "SaasTrialClaim";
ALTER TABLE "User" DROP COLUMN IF EXISTS "hasPassword";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20270101100000_social_login_076';

COMMIT;
