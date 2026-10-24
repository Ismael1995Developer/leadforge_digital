-- Meta CAPI: rastreio idempotente do envio de Purchase quando um Deal entra
-- em WON. Colunas dedicadas (não `metadata`) porque a reivindicação de envio
-- precisa ser uma UPDATE atômica condicional (WHERE status IN (...)) — a
-- forma mais simples de impedir que duas transições concorrentes disparem
-- duas compras, sem depender de lock explícito. Todos os Deals existentes
-- nascem como PENDING (nunca tentado) — nenhum é retroativamente marcado
-- como enviado.

-- CreateEnum
CREATE TYPE "MetaPurchaseStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "metaPurchaseAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "metaPurchaseLastAttemptAt" TIMESTAMP(3),
ADD COLUMN     "metaPurchaseLastError" TEXT,
ADD COLUMN     "metaPurchaseSentAt" TIMESTAMP(3),
ADD COLUMN     "metaPurchaseStatus" "MetaPurchaseStatus" NOT NULL DEFAULT 'PENDING';
