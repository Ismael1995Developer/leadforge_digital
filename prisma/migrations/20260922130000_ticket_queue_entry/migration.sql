-- Tickets MyFamily 2C, etapa 4 (docs/tickets-2c-fila-sla.md, seção 7).
--
-- Só aditiva, sem backfill:
--   * Ticket ganha os quatro campos da fila. Todos NULOS: nenhuma linha
--     existente muda, e nulo em `queueEnteredAt` é exatamente o que a regra
--     de negócio chama de "legado" (D16 — entra na ordem, sem SLA, sem
--     e-mail, sem backfill).
--   * TicketSlaClass (novo tipo, sem uso anterior).
--   * Índice da fila do espaço, numa tabela pequena.
--
-- Os valores novos de `TicketEmailKind` (QUEUE_ENTERED/EXECUTION_STARTED)
-- NÃO entram aqui de propósito: só fazem sentido junto do código que os
-- escreve (etapa 7, avisos ao solicitante). Adicioná-los agora seria valor
-- de enum morto.
--
-- Gerada com `prisma migrate diff` contra o leadforge_test já migrado (não
-- `prisma migrate dev`), pelo mesmo motivo registrado na migration da etapa
-- 3 (20260922120000_ticket_company_calendar): uma migration histórica deste
-- repo consulta `_prisma_migrations` dentro do próprio SQL e quebra o replay
-- no shadow database efêmero (P3006). O SQL abaixo é o que o diff produziu,
-- sem edição manual.

-- CreateEnum
CREATE TYPE "TicketSlaClass" AS ENUM ('STANDARD', 'URGENT');

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "queueEnteredAt" TIMESTAMP(3),
ADD COLUMN     "slaClass" "TicketSlaClass",
ADD COLUMN     "slaStartDueAt" TIMESTAMP(3),
ADD COLUMN     "slaStartTargetMinutes" INTEGER;

-- CreateIndex
CREATE INDEX "Ticket_tenantId_space_queueEnteredAt_idx" ON "Ticket"("tenantId", "space", "queueEnteredAt");
