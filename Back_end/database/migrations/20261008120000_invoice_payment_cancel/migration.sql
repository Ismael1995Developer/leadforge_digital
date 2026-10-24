-- Registro de pagamento completo (data, valor pago, forma; parcial) e
-- cancelamento lógico com motivo no lançamento financeiro. Só colunas novas,
-- todas nulas: nenhum dado existente é alterado. Lançamento PAID sem
-- `paidAmount` continua valendo o valor integral.
ALTER TABLE "Invoice" ADD COLUMN "paidAmount" DECIMAL(10,2),
ADD COLUMN "paymentMethod" TEXT,
ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelledById" TEXT,
ADD COLUMN "cancelReason" TEXT;
