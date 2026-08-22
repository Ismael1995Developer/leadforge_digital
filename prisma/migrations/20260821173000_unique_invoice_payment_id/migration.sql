-- Um Payment aprovado só pode liquidar uma Invoice. Valores NULL continuam
-- permitidos para todas as faturas ainda não pagas.
CREATE UNIQUE INDEX "Invoice_paymentId_key" ON "Invoice"("paymentId");
