-- Feature-027.1/027.2: catálogo de modelos de IA e carteira de tokens por
-- organização. Só acrescenta tabelas; nada existente muda.
CREATE TABLE "SaasAiModel" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "inputCentsPerMTok" INTEGER NOT NULL,
    "outputCentsPerMTok" INTEGER NOT NULL,
    "packages" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasAiModel_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasAiModel_prices_not_negative" CHECK ("inputCentsPerMTok" >= 0 AND "outputCentsPerMTok" >= 0)
);
CREATE UNIQUE INDEX "SaasAiModel_provider_modelId_key" ON "SaasAiModel"("provider", "modelId");

CREATE TABLE "SaasAiWallet" (
    "organizationId" TEXT NOT NULL,
    "balanceCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasAiWallet_pkey" PRIMARY KEY ("organizationId"),
    -- Saldo pré-pago: nunca negativo, nem por corrida.
    CONSTRAINT "SaasAiWallet_balance_not_negative" CHECK ("balanceCents" >= 0)
);

CREATE TABLE "SaasAiLedgerEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "balanceAfterCents" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaasAiLedgerEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasAiLedgerEntry_amount_not_zero" CHECK ("amountCents" <> 0),
    CONSTRAINT "SaasAiLedgerEntry_balance_not_negative" CHECK ("balanceAfterCents" >= 0),
    CONSTRAINT "SaasAiLedgerEntry_kind_known" CHECK ("kind" IN ('credit_purchase', 'debit_usage', 'adjustment')),
    CONSTRAINT "SaasAiLedgerEntry_sign_matches_kind" CHECK (
      ("kind" = 'credit_purchase' AND "amountCents" > 0) OR
      ("kind" = 'debit_usage' AND "amountCents" < 0) OR
      ("kind" = 'adjustment')
    )
);
CREATE UNIQUE INDEX "SaasAiLedgerEntry_idempotencyKey_key" ON "SaasAiLedgerEntry"("idempotencyKey");
CREATE INDEX "SaasAiLedgerEntry_organizationId_createdAt_idx" ON "SaasAiLedgerEntry"("organizationId", "createdAt");

ALTER TABLE "SaasAiWallet" ADD CONSTRAINT "SaasAiWallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasAiLedgerEntry" ADD CONSTRAINT "SaasAiLedgerEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasAiWallet"("organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
