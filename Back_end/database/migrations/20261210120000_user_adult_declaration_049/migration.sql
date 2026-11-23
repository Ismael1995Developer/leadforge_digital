-- Feature-049 (ECA Digital): data de nascimento e declaração de maioridade.
-- Só colunas novas e nulas: nenhum dado gravado muda; as contas anteriores
-- completam no próximo login.
ALTER TABLE "User" ADD COLUMN "birthDate" DATE;
ALTER TABLE "User" ADD COLUMN "adultDeclaredAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "adultDeclarationVersion" TEXT;

ALTER TABLE "SignupTermsAcceptance" ADD COLUMN "adultDeclarationVersion" TEXT;
