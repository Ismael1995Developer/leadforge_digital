-- Feature-076.2 — login social (Google e Microsoft) e registro contra teste
-- gratuito repetido. ADITIVA: uma coluna com default e três tabelas novas.
-- Nenhum dado existente é alterado nem apagado. Reversão manual: down.sql.
--
-- * "User"."hasPassword": default true. No Postgres 11+ a coluna com default
--   constante não reescreve a tabela; toda conta atual fica `true` (é o
--   backfill). Conta só social nasce `false` (076.5).
-- * "UserIdentity": conta externa vinculada. Única por (issuer, subject); um
--   provedor por usuário. Sem token do provedor.
-- * "SocialAuthTicket": ticket de uso único (só o hash), no máximo 10 min.
-- * "SaasTrialClaim": só o HMAC do e-mail canônico ou da identidade; sem
--   vínculo com usuário ou organização. O backfill precisa do segredo do
--   servidor e por isso é um script (scripts/backfill-trial-claims.ts), não
--   esta migration.
--
-- Os CHECKs garantem no banco o que o código já faz: emissor normalizado (sem
-- isso, "accounts.google.com" e "https://accounts.google.com" furariam a
-- unicidade), provedor em lista fechada, hash em hexadecimal e validade curta
-- do ticket.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "hasPassword" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "UserIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "emailAtLink" TEXT,
    "emailOwnershipProven" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "UserIdentity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserIdentity_provider_issuer_check" CHECK (
        ("provider" = 'google' AND "issuer" = 'https://accounts.google.com')
        OR ("provider" = 'microsoft' AND "issuer" ~ '^https://login\.microsoftonline\.com/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/v2\.0$')
    ),
    CONSTRAINT "UserIdentity_subject_check" CHECK ("subject" ~ '^[\x21-\x7E]{1,255}$'),
    CONSTRAINT "UserIdentity_emailAtLink_check" CHECK (
        "emailAtLink" IS NULL
        OR (char_length("emailAtLink") <= 320 AND "emailAtLink" = lower("emailAtLink"))
    )
);

-- CreateTable
CREATE TABLE "SocialAuthTicket" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "userId" TEXT,
    "provider" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT,
    "emailOwnershipProven" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT,
    "browserBindingHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialAuthTicket_pkey" PRIMARY KEY ("id"),
    -- login e link sempre de um usuário; signup nunca.
    CONSTRAINT "SocialAuthTicket_purpose_check" CHECK (
        ("purpose" IN ('login', 'link') AND "userId" IS NOT NULL)
        OR ("purpose" = 'signup' AND "userId" IS NULL)
    ),
    CONSTRAINT "SocialAuthTicket_provider_issuer_check" CHECK (
        ("provider" = 'google' AND "issuer" = 'https://accounts.google.com')
        OR ("provider" = 'microsoft' AND "issuer" ~ '^https://login\.microsoftonline\.com/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/v2\.0$')
    ),
    CONSTRAINT "SocialAuthTicket_subject_check" CHECK ("subject" ~ '^[\x21-\x7E]{1,255}$'),
    CONSTRAINT "SocialAuthTicket_hashes_check" CHECK (
        "tokenHash" ~ '^[0-9a-f]{64}$' AND "browserBindingHash" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "SocialAuthTicket_window_check" CHECK (
        "expiresAt" > "createdAt"
        AND "expiresAt" <= "createdAt" + INTERVAL '10 minutes'
        AND ("usedAt" IS NULL OR "usedAt" >= "createdAt")
    ),
    CONSTRAINT "SocialAuthTicket_text_check" CHECK (
        ("email" IS NULL OR (char_length("email") <= 320 AND "email" = lower("email")))
        AND ("name" IS NULL OR char_length("name") <= 200)
    )
);

-- CreateTable
CREATE TABLE "SaasTrialClaim" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasTrialClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasTrialClaim_kind_check" CHECK ("kind" IN ('email', 'provider')),
    CONSTRAINT "SaasTrialClaim_keyVersion_check" CHECK ("keyVersion" >= 1),
    CONSTRAINT "SaasTrialClaim_digest_check" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "SaasTrialClaim_expiresAt_check" CHECK ("expiresAt" > "createdAt")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserIdentity_issuer_subject_key" ON "UserIdentity"("issuer", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "UserIdentity_userId_provider_key" ON "UserIdentity"("userId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAuthTicket_tokenHash_key" ON "SocialAuthTicket"("tokenHash");

-- CreateIndex
CREATE INDEX "SocialAuthTicket_userId_idx" ON "SocialAuthTicket"("userId");

-- CreateIndex
CREATE INDEX "SocialAuthTicket_expiresAt_idx" ON "SocialAuthTicket"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SaasTrialClaim_productId_kind_digest_key" ON "SaasTrialClaim"("productId", "kind", "digest");

-- CreateIndex
CREATE INDEX "SaasTrialClaim_expiresAt_idx" ON "SaasTrialClaim"("expiresAt");

-- AddForeignKey
ALTER TABLE "UserIdentity" ADD CONSTRAINT "UserIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAuthTicket" ADD CONSTRAINT "SocialAuthTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasTrialClaim" ADD CONSTRAINT "SaasTrialClaim_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
