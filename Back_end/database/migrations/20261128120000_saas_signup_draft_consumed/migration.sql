-- Feature-033.C1: o rascunho do cadastro é marcado como consumido quando a
-- organização é criada (não é apagado: guarda os dados do CRM e o adiamento do 2FA).
-- Rascunhos antigos ficam com NULL (inofensivo).
ALTER TABLE "SaasSignupDraft" ADD COLUMN "consumedAt" TIMESTAMP(3);
