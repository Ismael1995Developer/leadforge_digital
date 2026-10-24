-- Autoria e idempotência na Message genérica (núcleo de atendimento).
-- Aditiva: quatro colunas anuláveis, sem default e sem backfill — as linhas
-- do dual-write do WhatsApp ficam com NULL e continuam válidas. O índice
-- único não colide com elas: o Postgres trata NULLs como distintos, então só
-- duas mensagens da MESMA conversa com a MESMA chave não-nula conflitam.
-- `IF NOT EXISTS`: reaplicar num banco que já tem as colunas/índice não falha.
--
-- Reversão (migration nova; nenhum dado de outra coluna é tocado):
--   DROP INDEX IF EXISTS "Message_conversationId_idempotencyKey_key";
--   ALTER TABLE "Message" DROP COLUMN IF EXISTS "idempotencyKey";
--   ALTER TABLE "Message" DROP COLUMN IF EXISTS "senderType";
--   ALTER TABLE "Message" DROP COLUMN IF EXISTS "senderName";
--   ALTER TABLE "Message" DROP COLUMN IF EXISTS "senderUserId";
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "senderUserId" TEXT;
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "senderName" TEXT;
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "senderType" TEXT;
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Message_conversationId_idempotencyKey_key"
  ON "Message"("conversationId", "idempotencyKey");
