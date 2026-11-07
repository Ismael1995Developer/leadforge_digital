-- Rascunho do cadastro público. Não cria organização, promoção, fatura nem tenant.
-- Recuperação: DROP TABLE "SaasSignupDraft";

CREATE TABLE "SaasSignupDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationName" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "twoFactorDeferredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasSignupDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasSignupDraft_userId_key" ON "SaasSignupDraft"("userId");

ALTER TABLE "SaasSignupDraft" ADD CONSTRAINT "SaasSignupDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
