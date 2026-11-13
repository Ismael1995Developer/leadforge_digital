-- Feature-029.4 — pedidos de serviço de cobrança única (implantação,
-- treinamento). Só acrescenta tabela e enum; nada existente muda.
CREATE TYPE "SaasServiceOrderStatus" AS ENUM ('open', 'paid', 'cancelled');

CREATE TABLE "SaasServiceOrder" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "offerVersionId" TEXT NOT NULL,
    "serviceKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "status" "SaasServiceOrderStatus" NOT NULL DEFAULT 'open',
    "requestedByUserId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "paymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasServiceOrder_pkey" PRIMARY KEY ("id"),
    -- Valor em centavos, sempre positivo; pago exige data e pagamento.
    CONSTRAINT "SaasServiceOrder_amount_positive" CHECK ("amountCents" > 0),
    CONSTRAINT "SaasServiceOrder_paid_consistent" CHECK (
      ("status" <> 'paid') OR ("paidAt" IS NOT NULL AND "paymentId" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "SaasServiceOrder_idempotencyKey_key" ON "SaasServiceOrder"("idempotencyKey");
CREATE UNIQUE INDEX "SaasServiceOrder_paymentId_key" ON "SaasServiceOrder"("paymentId");
CREATE INDEX "SaasServiceOrder_organizationId_status_idx" ON "SaasServiceOrder"("organizationId", "status");
CREATE INDEX "SaasServiceOrder_productId_idx" ON "SaasServiceOrder"("productId");
-- Um pedido aberto por organização, produto e serviço: duplo clique e corrida
-- devolvem o mesmo pedido.
CREATE UNIQUE INDEX "SaasServiceOrder_open_key" ON "SaasServiceOrder"("organizationId", "productId", "serviceKey") WHERE "status" = 'open';

ALTER TABLE "SaasServiceOrder" ADD CONSTRAINT "SaasServiceOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
