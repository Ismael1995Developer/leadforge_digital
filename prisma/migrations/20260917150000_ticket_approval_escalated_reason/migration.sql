-- Novo motivo de superação de token de aprovação: encaminhamento automático
-- ao segundo aprovador quando o principal não responde no prazo configurado.
--
-- Aditivo: só acrescenta um valor ao enum existente. Nenhuma linha é tocada.
ALTER TYPE "TicketApprovalSupersededReason" ADD VALUE 'ESCALATED_TO_SECONDARY';
