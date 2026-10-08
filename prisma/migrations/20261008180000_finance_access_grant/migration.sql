-- Acesso delegado ao Financeiro (salários, pró-labore, distribuição de lucro
-- e escopo da chave de agente). Tabela e enum novos: nenhum dado existente é
-- alterado. Sem concessão, todo mundo continua com o acesso de hoje.
CREATE TYPE "FinanceGrantCapability" AS ENUM ('READ', 'WRITE', 'SENSITIVE');

CREATE TABLE "FinanceAccessGrant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "capability" "FinanceGrantCapability" NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "FinanceAccessGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FinanceAccessGrant_tenantId_userId_space_idx" ON "FinanceAccessGrant"("tenantId", "userId", "space");

-- Uma concessão ATIVA por (tenant, usuário, espaço, capacidade). Revogada
-- fica como histórico e libera a chave para uma concessão nova. O Prisma não
-- representa índice parcial: ele vive só aqui.
CREATE UNIQUE INDEX "FinanceAccessGrant_active_key" ON "FinanceAccessGrant"("tenantId", "userId", "space", "capability") WHERE "revokedAt" IS NULL;
