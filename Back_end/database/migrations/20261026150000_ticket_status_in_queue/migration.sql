-- Status técnico intermediário: triagem liberou a execução (READY/APPROVED),
-- mas o atendimento (cronômetro) ainda não começou. OPEN fica só pré-liberação.
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'IN_QUEUE';
