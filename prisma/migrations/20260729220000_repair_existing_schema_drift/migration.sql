-- Repara diferenças antigas entre schema.prisma e bancos já em uso.
-- As operações são aditivas e idempotentes para preservar instalações legadas.

ALTER TYPE "ContractStatus"
    ADD VALUE IF NOT EXISTS 'CANCELLED_BY_EXPIRATION';

ALTER TYPE "ProposalStatus"
    ADD VALUE IF NOT EXISTS 'COMPLETED';

ALTER TYPE "ProposalStatus"
    ADD VALUE IF NOT EXISTS 'CANCELLED';

ALTER TABLE "Contract"
    ADD COLUMN IF NOT EXISTS "sentAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "signatureDeadline" TIMESTAMP(3);

ALTER TABLE "Invoice"
    ADD COLUMN IF NOT EXISTS "chargeError" TEXT;
