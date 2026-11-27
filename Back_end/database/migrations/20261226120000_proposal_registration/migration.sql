-- Feature-062. Cadastro complementar depois do pagamento.
-- Aditiva: tabela nova. Propostas e clientes já gravados não são reescritos.

CREATE TABLE "ProposalRegistration" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "space" TEXT NOT NULL,
  "proposalId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  "payerEmail" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProposalRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProposalRegistration_proposalId_key" ON "ProposalRegistration"("proposalId");
CREATE UNIQUE INDEX "ProposalRegistration_tokenHash_key" ON "ProposalRegistration"("tokenHash");
CREATE INDEX "ProposalRegistration_tenantId_space_idx" ON "ProposalRegistration"("tenantId", "space");

ALTER TABLE "ProposalRegistration"
  ADD CONSTRAINT "ProposalRegistration_proposalId_fkey"
  FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
