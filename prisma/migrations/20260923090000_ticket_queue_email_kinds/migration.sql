-- Tickets MyFamily 2C, etapa 7 (docs/tickets-2c-fila-sla.md).
--
-- Só adiciona dois valores ao enum TicketEmailKind — nenhuma tabela, nenhuma
-- linha existente tocada. `ALTER TYPE ... ADD VALUE` não pode ser usado na
-- mesma transação que o adiciona (por isso esta migration só ADICIONA,
-- nunca usa os valores novos).
--
-- QUEUE_ENTERED é escrito a partir desta etapa (rotas de triagem, decisão do
-- aprovador e vínculo com projeto, depois do commit). EXECUTION_STARTED é
-- adicionado agora porque `TicketEmailKind` não tem outra migration prevista
-- antes da etapa 8 (queue-sweep), que é quem grava esse valor — sem esta
-- migration agora, a etapa 8 precisaria de uma migration só para isso.

-- AlterEnum
ALTER TYPE "TicketEmailKind" ADD VALUE 'QUEUE_ENTERED';
ALTER TYPE "TicketEmailKind" ADD VALUE 'EXECUTION_STARTED';
