-- Feature-047.1 — campanha do afiliado e liberação de demonstração.
--
-- Aditiva e compatível: afiliados existentes ficam PERCENT com 1 mensalidade
-- (o comportamento de hoje: comissão só na primeira cobrança). `commissionMonths`
-- NULL = enquanto for cliente.

CREATE TYPE "SaasCommissionType" AS ENUM ('PERCENT', 'FIXED');

ALTER TABLE "SaasReferralCode"
  ADD COLUMN "commissionType" "SaasCommissionType" NOT NULL DEFAULT 'PERCENT',
  ADD COLUMN "commissionFixedCents" INTEGER,
  ADD COLUMN "commissionMonths" INTEGER DEFAULT 1;

-- Travas no banco (a validação de entrada é o Zod; isto impede gravação torta
-- por qualquer outro caminho).
ALTER TABLE "SaasReferralCode"
  ADD CONSTRAINT "SaasReferralCode_commissionMonths_check"
    CHECK ("commissionMonths" IS NULL OR ("commissionMonths" BETWEEN 1 AND 120)),
  ADD CONSTRAINT "SaasReferralCode_commissionFixedCents_check"
    CHECK ("commissionFixedCents" IS NULL OR "commissionFixedCents" >= 0);

CREATE TABLE "SaasAffiliateDemoGrant" (
    "id" TEXT NOT NULL,
    "codeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasAffiliateDemoGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasAffiliateDemoGrant_tokenHash_key" ON "SaasAffiliateDemoGrant"("tokenHash");
CREATE INDEX "SaasAffiliateDemoGrant_codeId_idx" ON "SaasAffiliateDemoGrant"("codeId");

ALTER TABLE "SaasAffiliateDemoGrant"
  ADD CONSTRAINT "SaasAffiliateDemoGrant_codeId_fkey"
  FOREIGN KEY ("codeId") REFERENCES "SaasReferralCode"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
