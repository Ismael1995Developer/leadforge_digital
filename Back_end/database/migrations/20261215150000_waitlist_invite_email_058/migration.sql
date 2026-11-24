-- Feature-058.5 — convite da lista de espera por e-mail (autorizado pelo dono em
-- 2026-11-24). Aditiva: uma coluna que marca quando o e-mail do convite saiu, para
-- que o botão manual nunca reenvie para a mesma pessoa.
ALTER TABLE "SaasWaitlistEntry" ADD COLUMN "inviteEmailSentAt" TIMESTAMP(3);
