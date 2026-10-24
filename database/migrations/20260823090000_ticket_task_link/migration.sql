-- Evolução do módulo Tickets — vínculo 1:1 Ticket <-> Task automática.
-- Ticket.taskId e Task.ticketId são AMBOS únicos — defesa em profundidade:
-- nem um Ticket pode apontar pra mais de uma Task, nem uma Task pode
-- apontar pra mais de um Ticket, mesmo que o advisory lock de
-- ensureTicketTask (lib/tickets/repository.ts) seja pulado por um bug
-- futuro. Aditiva, sem backfill: tickets legados ficam com taskId = null
-- até alguém clicar "Criar tarefa" (idempotente) ou até um backfill futuro.

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "ticketId" TEXT;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "taskId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Task_ticketId_key" ON "Task"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_taskId_key" ON "Ticket"("taskId");
