-- Termos do encaminhamento ao 2º aprovador, congelados na emissão do pedido.
--
-- Cinco colunas NULÁVEIS em TicketApprovalToken. Nenhuma linha existente é
-- alterada: os pedidos anteriores ficam com `escalationSnapshotAt` nulo, que é
-- o marcador explícito de "legado" — o escalonamento automático NÃO os
-- processa, em vez de calcular o prazo por uma configuração que talvez já
-- tenha mudado (isso seria inventar valor histórico).
--
-- O índice serve à varredura, que agora filtra por vencimento no banco.
ALTER TABLE "TicketApprovalToken" ADD COLUMN     "escalationDueAt" TIMESTAMP(3),
ADD COLUMN     "escalationSnapshotAt" TIMESTAMP(3),
ADD COLUMN     "snapshotBusinessHoursOnly" BOOLEAN,
ADD COLUMN     "snapshotResponseHours" INTEGER,
ADD COLUMN     "snapshotSecondaryEmail" TEXT;

-- CreateIndex
CREATE INDEX "TicketApprovalToken_approverOrder_escalationDueAt_idx" ON "TicketApprovalToken"("approverOrder", "escalationDueAt");
