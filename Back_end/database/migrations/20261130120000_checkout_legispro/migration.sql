-- Feature-036: checkout único do LegisPro.
-- Aditiva: duas colunas opcionais no rascunho do cadastro e a tabela do
-- ticket de uso único que troca a confirmação do e-mail por sessão.

-- AlterTable
ALTER TABLE "SaasSignupDraft" ADD COLUMN     "billingCycle" "SaasBillingCycle",
ADD COLUMN     "packageCode" "SaasPackageCode";

-- CreateTable
CREATE TABLE "CheckoutLoginTicket" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutLoginTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutLoginTicket_tokenHash_key" ON "CheckoutLoginTicket"("tokenHash");

-- CreateIndex
CREATE INDEX "CheckoutLoginTicket_userId_idx" ON "CheckoutLoginTicket"("userId");

-- AddForeignKey
ALTER TABLE "CheckoutLoginTicket" ADD CONSTRAINT "CheckoutLoginTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
