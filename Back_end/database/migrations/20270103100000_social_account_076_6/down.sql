-- Reversão manual da Feature-076.6. Não é executada pelo `migrate deploy`.
-- Tickets `reauth` são efêmeros (no máximo 10 min) e saem antes da trava
-- antiga voltar. Ordem de reversão da 076: 076.6, 076.5, 076.3, 076.2.
BEGIN;

DROP TABLE IF EXISTS "AccountSecurityEvent";

DELETE FROM "SocialAuthTicket" WHERE "purpose" = 'reauth';

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT IF EXISTS "SocialAuthTicket_purpose_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_purpose_check" CHECK (
    ("purpose" IN ('login', 'link') AND "userId" IS NOT NULL)
    OR ("purpose" = 'signup' AND "userId" IS NULL)
);

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT IF EXISTS "SocialAuthTicket_signup_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_signup_check" CHECK (
    (
        "purpose" = 'signup'
        AND "signupContext" IS NOT NULL
        AND jsonb_typeof("signupContext") = 'object'
    )
    OR (
        "purpose" <> 'signup'
        AND "signupContext" IS NULL
        AND "signupEmail" IS NULL
        AND "codeHash" IS NULL
        AND "codeSends" = 0
    )
);

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20270103100000_social_account_076_6';

COMMIT;
