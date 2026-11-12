-- Feature-026.2 — dados cadastrais no cadastro SaaS e confirmação de e-mail por CÓDIGO.
-- Aditiva: colunas novas anuláveis (cadastros já existentes seguem válidos) e tabela nova.

ALTER TABLE "SaasSignupDraft"
  ADD COLUMN "contactName"  TEXT,
  ADD COLUMN "personType"   "ClientPersonType",
  ADD COLUMN "cpfCnpj"      TEXT,
  ADD COLUMN "phone"        TEXT,
  ADD COLUMN "zipCode"      TEXT,
  ADD COLUMN "streetName"   TEXT,
  ADD COLUMN "streetNumber" TEXT,
  ADD COLUMN "complement"   TEXT,
  ADD COLUMN "neighborhood" TEXT,
  ADD COLUMN "city"         TEXT,
  ADD COLUMN "state"        TEXT;

-- Código de 6 dígitos enviado por e-mail (só o HMAC é gravado). Validade curta,
-- uso único, tentativas limitadas.
CREATE TABLE "EmailVerificationCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerificationCode_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailVerificationCode_userId_createdAt_idx"
  ON "EmailVerificationCode"("userId", "createdAt");

ALTER TABLE "EmailVerificationCode"
  ADD CONSTRAINT "EmailVerificationCode_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
