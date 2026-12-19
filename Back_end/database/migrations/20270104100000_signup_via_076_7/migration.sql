-- Feature-076.7 — origem do cadastro no funil do teste.
--
-- "signupVia" diz como a conta do cadastro público foi criada: com senha
-- (`password`) ou pelo provedor (`google`, `microsoft`). Só para contar o
-- funil por origem: nenhum dado do provedor, e-mail ou identificador.
-- Rascunhos anteriores ficam com NULL (origem desconhecida). Nada mais muda.

ALTER TABLE "SaasSignupDraft" ADD COLUMN "signupVia" TEXT;

ALTER TABLE "SaasSignupDraft" ADD CONSTRAINT "SaasSignupDraft_signupVia_check" CHECK (
    "signupVia" IS NULL OR "signupVia" IN ('password', 'google', 'microsoft')
);
