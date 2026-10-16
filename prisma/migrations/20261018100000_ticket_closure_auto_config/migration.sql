-- Configuracao por Space do encerramento automatico de chamados em
-- "aguardando confirmacao" + lembrete (uma vez por ciclo). Aditiva; os
-- defaults reproduzem o comportamento anterior (ligado, 48h uteis, sem
-- lembrete). Rollback: DROP das 4 colunas de TicketNotificationConfig e da
-- coluna TicketClosureCycle.reminderSentAt (o codigo anterior as ignora).

ALTER TABLE "TicketNotificationConfig"
  ADD COLUMN "closureAutoEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "closureWindowHours" INTEGER NOT NULL DEFAULT 48,
  ADD COLUMN "closureCountBusinessHoursOnly" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "closureReminderEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TicketClosureCycle" ADD COLUMN "reminderSentAt" TIMESTAMP(3);
