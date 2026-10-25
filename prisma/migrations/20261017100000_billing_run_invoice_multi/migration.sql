-- M4: varias competencias (fechamentos) numa mesma fatura.
-- BillingRun.invoiceId deixa de ser unico e vira indice comum.
-- Invoice.billingRunId continua unico e aponta o fechamento mais antigo
-- (ancora): 1 fatura por conjunto de fechamentos, idempotencia preservada.
--
-- Rollback seguro SO se nenhuma fatura tiver mais de um fechamento:
--   SELECT "invoiceId" FROM "BillingRun" WHERE "invoiceId" IS NOT NULL
--   GROUP BY 1 HAVING count(*) > 1;   -- precisa vir vazio
--   DROP INDEX "BillingRun_invoiceId_idx";
--   CREATE UNIQUE INDEX "BillingRun_invoiceId_key" ON "BillingRun"("invoiceId");
-- Se houver, estornar a fatura consolidada antes (cancela os fechamentos).

DROP INDEX "BillingRun_invoiceId_key";
CREATE INDEX "BillingRun_invoiceId_idx" ON "BillingRun"("invoiceId");
