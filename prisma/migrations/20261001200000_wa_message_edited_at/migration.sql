-- Edição de mensagem do WhatsApp ("editada"): aditiva e nulável — mensagens
-- existentes ficam como nunca editadas.
-- AlterTable
ALTER TABLE "WaMessage" ADD COLUMN     "editedAt" TIMESTAMP(3);
