-- Feature-038.2: carteira de crédito de plano, razão e comissões de afiliado.
-- Só acrescenta tabelas e duas colunas anuláveis; nada existente muda.
-- CreateEnum
CREATE TYPE "SaasCommissionStatus" AS ENUM ('ACCRUED', 'AVAILABLE', 'PAID', 'REVERSED');

-- AlterTable
ALTER TABLE "SaasReferralAttribution" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "reversedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SaasCreditWallet" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "balanceCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasCreditWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasCreditLedgerEntry" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "balanceAfterCents" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "refType" TEXT,
    "refId" TEXT,
    "reason" TEXT,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasCreditLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasAffiliateCommission" (
    "id" TEXT NOT NULL,
    "attributionId" TEXT NOT NULL,
    "codeId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" "SaasCommissionStatus" NOT NULL DEFAULT 'AVAILABLE',
    "availableAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "paidById" TEXT,
    "paymentNote" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasAffiliateCommission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasCreditWallet_organizationId_productKey_key" ON "SaasCreditWallet"("organizationId", "productKey");

-- CreateIndex
CREATE UNIQUE INDEX "SaasCreditLedgerEntry_idempotencyKey_key" ON "SaasCreditLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SaasCreditLedgerEntry_walletId_createdAt_idx" ON "SaasCreditLedgerEntry"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "SaasCreditLedgerEntry_refType_refId_idx" ON "SaasCreditLedgerEntry"("refType", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "SaasAffiliateCommission_attributionId_key" ON "SaasAffiliateCommission"("attributionId");

-- CreateIndex
CREATE INDEX "SaasAffiliateCommission_status_availableAt_idx" ON "SaasAffiliateCommission"("status", "availableAt");

-- CreateIndex
CREATE INDEX "SaasAffiliateCommission_codeId_idx" ON "SaasAffiliateCommission"("codeId");

-- AddForeignKey
ALTER TABLE "SaasCreditWallet" ADD CONSTRAINT "SaasCreditWallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "SaasCreditWallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaasAffiliateCommission" ADD CONSTRAINT "SaasAffiliateCommission_attributionId_fkey" FOREIGN KEY ("attributionId") REFERENCES "SaasReferralAttribution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Saldo nunca negativo, nem por corrida; razão coerente (valor, sinal e tipo).
ALTER TABLE "SaasCreditWallet" ADD CONSTRAINT "SaasCreditWallet_balance_not_negative" CHECK ("balanceCents" >= 0);
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_amount_not_zero" CHECK ("amountCents" <> 0);
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_balance_not_negative" CHECK ("balanceAfterCents" >= 0);
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_kind_known" CHECK ("kind" IN ('referral_reward', 'referral_reversal', 'charge_applied', 'charge_restored', 'adjustment'));
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_sign_matches_kind" CHECK (
  ("kind" IN ('referral_reward', 'charge_restored') AND "amountCents" > 0) OR
  ("kind" IN ('referral_reversal', 'charge_applied') AND "amountCents" < 0) OR
  ("kind" = 'adjustment')
);
ALTER TABLE "SaasAffiliateCommission" ADD CONSTRAINT "SaasAffiliateCommission_amount_positive" CHECK ("amountCents" > 0);
