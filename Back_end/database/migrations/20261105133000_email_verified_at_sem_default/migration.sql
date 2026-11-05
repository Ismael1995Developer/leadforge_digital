-- Tira o default que fazia conta nova nascer com o e-mail confirmado.
-- Não altera o backfill: linhas que já têm data continuam com ela.
-- Recuperação: ALTER TABLE "User" ALTER COLUMN "emailVerifiedAt" SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "User" ALTER COLUMN "emailVerifiedAt" DROP DEFAULT;
