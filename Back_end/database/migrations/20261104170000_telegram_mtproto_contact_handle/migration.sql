-- Feature-010.2: conta de atendimento via MTProto e @usuário de exibição.
-- Só um valor de enum e uma coluna anulável. Nenhuma linha existente muda.
-- Migration própria: o Postgres não deixa USAR um valor de enum na mesma
-- transação em que ele foi adicionado. `IF NOT EXISTS` / `IF NOT EXISTS` na
-- coluna: reaplicar num banco que já tem a mudança não falha.
ALTER TYPE "ChannelProviderType" ADD VALUE IF NOT EXISTS 'TELEGRAM_MTPROTO';

ALTER TABLE "Contact" ADD COLUMN IF NOT EXISTS "handle" TEXT;
