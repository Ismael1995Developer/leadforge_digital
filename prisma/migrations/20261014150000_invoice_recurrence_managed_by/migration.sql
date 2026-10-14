-- PR 4C.1 — recorrência automática do cliente SaaS (ciclo de vida).
--
-- Aditiva e sem backfill: a coluna é opcional e toda série existente fica
-- NULL, isto é, continua sob o motor genérico do Financeiro. Só as séries
-- criadas pelo ciclo de vida (com a trava CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED
-- ligada) recebem CUSTOMER_LIFECYCLE.
CREATE TYPE "InvoiceRecurrenceManager" AS ENUM ('CUSTOMER_LIFECYCLE');

ALTER TABLE "Invoice" ADD COLUMN "recurrenceManagedBy" "InvoiceRecurrenceManager";

-- Árbitro final de "uma competência = uma fatura": numa série gerida pelo
-- ciclo de vida não podem coexistir duas faturas vivas (nem excluídas, nem
-- canceladas) com o mesmo vencimento. Índice parcial — o Prisma não o
-- expressa no schema. Não cobre as séries genéricas (coluna NULL).
CREATE UNIQUE INDEX "Invoice_lifecycle_series_due_key"
  ON "Invoice" ("tenantId", "space", "recurringGroupId", "dueDate")
  WHERE "recurrenceManagedBy" IS NOT NULL
    AND "deletedAt" IS NULL
    AND "status" <> 'CANCELLED';
