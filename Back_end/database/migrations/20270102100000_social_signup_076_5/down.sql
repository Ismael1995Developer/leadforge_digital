-- Reversão manual da Feature-076.5. Não é executada pelo `migrate deploy`.
--
-- ABORTA, sem mexer em nada, se existir conta sem senha gravada
-- ("password" IS NULL): voltar o NOT NULL exigiria inventar uma senha, e a
-- pessoa perderia o acesso. Tickets de cadastro são efêmeros (no máximo
-- 30 min) e saem junto.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "password" IS NULL) THEN
    RAISE EXCEPTION 'Reversão 076.5 recusada: há conta sem senha gravada (password IS NULL).';
  END IF;
END
$$;

DELETE FROM "SocialAuthTicket" WHERE "purpose" = 'signup';

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT IF EXISTS "SocialAuthTicket_code_check";
ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT IF EXISTS "SocialAuthTicket_signup_check";
ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT IF EXISTS "SocialAuthTicket_window_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_window_check" CHECK (
    "expiresAt" > "createdAt"
    AND "expiresAt" <= "createdAt" + INTERVAL '10 minutes'
    AND ("usedAt" IS NULL OR "usedAt" >= "createdAt")
);
ALTER TABLE "SocialAuthTicket"
    DROP COLUMN IF EXISTS "codeSends",
    DROP COLUMN IF EXISTS "codeAttempts",
    DROP COLUMN IF EXISTS "codeHash",
    DROP COLUMN IF EXISTS "signupEmail",
    DROP COLUMN IF EXISTS "signupContext";

ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_password_presence_check";
ALTER TABLE "User" ALTER COLUMN "password" SET NOT NULL;

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20270102100000_social_signup_076_5';

COMMIT;
