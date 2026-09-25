-- Um Ticket pode ter várias Tasks (trabalho adicional).
-- Remove o 1:1 de Task.ticketId; mantém índice para listagem/fechamento.

DROP INDEX IF EXISTS "Task_ticketId_key";

CREATE INDEX IF NOT EXISTS "Task_ticketId_idx" ON "Task"("ticketId");
