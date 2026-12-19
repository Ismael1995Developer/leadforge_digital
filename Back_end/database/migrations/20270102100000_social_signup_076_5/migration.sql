-- Feature-076.5 — cadastro social. Não reescreve dado de conta existente.
--
-- * "User"."password" passa a aceitar NULL: a conta criada só com Google ou
--   Microsoft não tem senha nenhuma (nem senha aleatória "inutilizável"). O
--   CHECK amarra a regra no banco: "hasPassword" = true exige hash gravado.
--   Toda conta atual tem hash e "hasPassword" = true, então o CHECK já vale.
--   O login com senha recusa "hasPassword" = false antes de comparar
--   (`canLoginWithPassword`).
-- * "SocialAuthTicket" ganha o que o ticket de CADASTRO precisa:
--   - "signupContext": contexto original do cadastro (produto, intenção,
--     indicação), lido do cookie assinado no início e gravado pelo callback.
--     Obrigatório no `signup`, proibido nas outras finalidades;
--   - "signupEmail", "codeHash", "codeAttempts", "codeSends": o código de
--     confirmação do e-mail quando o provedor não comprova a posse. A conta
--     só é criada depois do código: até lá não existe usuário.
--   - prazo: `signup` até 30 min (formulário + e-mail); `login`/`link`
--     continuam com no máximo 10 min.

-- Tickets de cadastro anteriores a esta etapa não têm contexto e nunca são
-- aceitos (a 076.4 não emite `signup`; só testes criaram). São efêmeros.
DELETE FROM "SocialAuthTicket" WHERE "purpose" = 'signup';

ALTER TABLE "User" ALTER COLUMN "password" DROP NOT NULL;
ALTER TABLE "User" ADD CONSTRAINT "User_password_presence_check"
    CHECK ("hasPassword" = false OR "password" IS NOT NULL);

ALTER TABLE "SocialAuthTicket"
    ADD COLUMN "signupContext" JSONB,
    ADD COLUMN "signupEmail" TEXT,
    ADD COLUMN "codeHash" TEXT,
    ADD COLUMN "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "codeSends" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SocialAuthTicket" DROP CONSTRAINT "SocialAuthTicket_window_check";
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_window_check" CHECK (
    "expiresAt" > "createdAt"
    AND "expiresAt" <= "createdAt" + (
        CASE WHEN "purpose" = 'signup' THEN INTERVAL '30 minutes' ELSE INTERVAL '10 minutes' END
    )
    AND ("usedAt" IS NULL OR "usedAt" >= "createdAt")
);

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

ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_code_check" CHECK (
    ("codeHash" IS NULL OR "codeHash" ~ '^[0-9a-f]{64}$')
    AND ("signupEmail" IS NULL OR (char_length("signupEmail") <= 320 AND "signupEmail" = lower("signupEmail")))
    AND "codeAttempts" BETWEEN 0 AND 5
    AND "codeSends" BETWEEN 0 AND 3
);
