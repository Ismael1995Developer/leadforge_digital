-- Feature-027.4 — roteador de modelos (preço de origem), configuração de
-- câmbio/margem e aceite dos termos de IA. Só acrescenta; nada existente muda.
ALTER TABLE "SaasAiModel" ADD COLUMN "sourceInputMicroUsdPerMTok" INTEGER,
ADD COLUMN "sourceOutputMicroUsdPerMTok" INTEGER,
ADD COLUMN "sourcePricedAt" TIMESTAMP(3),
ADD CONSTRAINT "SaasAiModel_source_price_nonnegative" CHECK (
  ("sourceInputMicroUsdPerMTok" IS NULL OR "sourceInputMicroUsdPerMTok" >= 0)
  AND ("sourceOutputMicroUsdPerMTok" IS NULL OR "sourceOutputMicroUsdPerMTok" >= 0)
);

CREATE TABLE "SaasAiSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "fxCentsPerUsd" INTEGER NOT NULL,
    "marginPct" INTEGER NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasAiSettings_pkey" PRIMARY KEY ("id"),
    -- Linha única; câmbio entre R$ 0,01 e R$ 100 por dólar; margem de 0 a 500%.
    CONSTRAINT "SaasAiSettings_single_row" CHECK ("id" = 'default'),
    CONSTRAINT "SaasAiSettings_fx_range" CHECK ("fxCentsPerUsd" BETWEEN 1 AND 10000),
    CONSTRAINT "SaasAiSettings_margin_range" CHECK ("marginPct" BETWEEN 0 AND 500)
);

CREATE TABLE "SaasAiTermsAcceptance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "acceptedByUserId" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasAiTermsAcceptance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasAiTermsAcceptance_organizationId_termsVersion_key" ON "SaasAiTermsAcceptance"("organizationId", "termsVersion");

ALTER TABLE "SaasAiTermsAcceptance" ADD CONSTRAINT "SaasAiTermsAcceptance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
