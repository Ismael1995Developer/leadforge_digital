-- M9: recebimento individual de fatura (parcelas manuais e do gateway).
-- Aditiva e só de inserção. Sem backfill: faturas anteriores nao tem linhas.
-- Rollback: DROP TABLE "InvoiceReceipt"; DROP TYPE "InvoiceReceiptSource";
-- (o codigo anterior ignora a tabela; Invoice.paidAmount segue sendo o total).

CREATE TYPE "InvoiceReceiptSource" AS ENUM ('MANUAL', 'GATEWAY');

CREATE TABLE "InvoiceReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "method" TEXT,
    "source" "InvoiceReceiptSource" NOT NULL,
    "paymentId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InvoiceReceipt_paymentId_key" ON "InvoiceReceipt"("paymentId");
CREATE INDEX "InvoiceReceipt_tenantId_space_invoiceId_idx" ON "InvoiceReceipt"("tenantId", "space", "invoiceId");

ALTER TABLE "InvoiceReceipt" ADD CONSTRAINT "InvoiceReceipt_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
