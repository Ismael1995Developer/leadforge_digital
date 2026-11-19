-- Feature-045.8: so indices (nenhum dado muda).
-- Listas por cliente (ficha do cliente, bloqueio por inadimplencia, hub, ciclo
-- de vida), faturas por vencimento, propostas/contratos por data e pagamentos
-- da fatura (Payment.reference = 'invoice:<id>').
CREATE INDEX "Invoice_tenantId_space_clientId_idx" ON "Invoice"("tenantId", "space", "clientId");
CREATE INDEX "Invoice_tenantId_space_dueDate_idx" ON "Invoice"("tenantId", "space", "dueDate");
CREATE INDEX "Proposal_tenantId_space_clientId_idx" ON "Proposal"("tenantId", "space", "clientId");
CREATE INDEX "Proposal_tenantId_space_createdAt_idx" ON "Proposal"("tenantId", "space", "createdAt");
CREATE INDEX "Contract_tenantId_space_clientId_idx" ON "Contract"("tenantId", "space", "clientId");
CREATE INDEX "Contract_tenantId_space_createdAt_idx" ON "Contract"("tenantId", "space", "createdAt");
CREATE INDEX "Deal_tenantId_space_clientId_idx" ON "Deal"("tenantId", "space", "clientId");
CREATE INDEX "Task_tenantId_space_clientId_idx" ON "Task"("tenantId", "space", "clientId");
CREATE INDEX "Payment_reference_idx" ON "Payment"("reference");
