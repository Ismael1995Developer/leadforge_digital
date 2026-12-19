-- Reversão manual da Feature-076.7 (origem do cadastro). Não é executada pelo
-- `migrate deploy`. A coluna só alimenta o funil; apagar perde a origem dos
-- cadastros feitos desde a 076.7. Ordem de reversão da 076: 076.7, 076.6, ...
BEGIN;

ALTER TABLE "SaasSignupDraft" DROP CONSTRAINT IF EXISTS "SaasSignupDraft_signupVia_check";
ALTER TABLE "SaasSignupDraft" DROP COLUMN IF EXISTS "signupVia";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20270104100000_signup_via_076_7';

COMMIT;
