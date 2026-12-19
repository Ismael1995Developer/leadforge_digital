-- Feature-076.6 — segurança da conta (vincular, desvincular, reautenticar).
--
-- O ticket social ganha a finalidade `reauth`, emitida quando a pessoa refaz o
-- login no provedor para confirmar uma ação sensível (desligar o 2FA, vincular
-- ou desvincular sem senha). Como `login` e `link`, é sempre de um usuário e
-- vale no máximo 10 minutos (a janela de 30 é só do `signup`).
--
-- A volta do provedor sozinha não prova um login recente (o Google não diz
-- quando a pessoa digitou a senha). Por isso o `reauth` de conta sem 2FA
-- carrega também um código enviado ao e-mail da conta: só ele, fora o
-- `signup`, pode ter "codeHash" e "codeSends" (no máximo 1 envio).
--
-- Trilha de conta SEM escritório: tabela própria, sem tenant, para a mudança
-- de segurança de um cliente ainda sem tenant não cair no tenant da agência.
-- Nenhum dado existente muda.

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT "SocialAuthTicket_purpose_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_purpose_check" CHECK (
    ("purpose" IN ('login', 'link', 'reauth') AND "userId" IS NOT NULL)
    OR ("purpose" = 'signup' AND "userId" IS NULL)
);

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT "SocialAuthTicket_signup_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_signup_check" CHECK (
    (
        "purpose" = 'signup'
        AND "signupContext" IS NOT NULL
        AND jsonb_typeof("signupContext") = 'object'
    )
    OR (
        "purpose" = 'reauth'
        AND "signupContext" IS NULL
        AND "signupEmail" IS NULL
        AND "codeSends" <= 1
        AND ("codeHash" IS NULL OR "codeSends" = 1)
    )
    OR (
        "purpose" IN ('login', 'link')
        AND "signupContext" IS NULL
        AND "signupEmail" IS NULL
        AND "codeHash" IS NULL
        AND "codeSends" = 0
    )
);

CREATE TABLE "AccountSecurityEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountSecurityEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AccountSecurityEvent_type_check" CHECK (
        "type" IN ('PASSWORD_SET', 'PASSWORD_CHANGED', 'IDENTITY_LINKED', 'IDENTITY_UNLINKED', 'TWO_FACTOR_DISABLED')
    ),
    CONSTRAINT "AccountSecurityEvent_entity_check" CHECK (
        "entity" IN ('User', 'UserIdentity') AND char_length("entityId") BETWEEN 1 AND 64
    )
);

CREATE INDEX "AccountSecurityEvent_userId_createdAt_idx" ON "AccountSecurityEvent"("userId", "createdAt");

ALTER TABLE "AccountSecurityEvent" ADD CONSTRAINT "AccountSecurityEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
