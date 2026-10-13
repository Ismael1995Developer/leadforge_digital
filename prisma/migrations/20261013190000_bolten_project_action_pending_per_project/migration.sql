-- No máximo UMA ação PENDING por PROJETO Bolten (PR 4B.1, revisão corretiva).
--
-- A ação manual é executada no projeto ("externalProjectId"), e um projeto
-- pode mudar de cliente. O índice "…_one_pending_per_client_key" impede duas
-- pendências do mesmo CLIENTE, mas deixava passar:
--     cliente A -> DEACTIVATE do projeto P1 (PENDING)
--     cliente B -> outra ação do MESMO projeto P1 (PENDING)
-- quando P1 era religado a B antes de A ser reconciliado.
--
-- Escopo tenant + espaço + projeto, só linhas PENDING. "externalProjectId" é
-- NOT NULL e a tabela não tem soft delete, então não há linha "escondida" do
-- índice. O mesmo project_id em outro tenant ou espaço não colide (isolamento).
--
-- Aditiva: só um índice numa tabela criada vazia pela migration anterior.
CREATE UNIQUE INDEX "BoltenProjectAction_one_pending_per_project_key"
ON "BoltenProjectAction" ("tenantId", "space", "externalProjectId")
WHERE "status" = 'PENDING';
