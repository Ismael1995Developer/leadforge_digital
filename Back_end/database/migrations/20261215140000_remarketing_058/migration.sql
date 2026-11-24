-- Feature-058.4 — remarketing por cupom e e-mail na recuperação. Aditiva:
-- 1) o cupom pode ser marcado para um motivo de recuperação (coluna nova,
--    nula para todos os cupons existentes);
-- 2) o canal da regra de recuperação passa a aceitar INTERNAL_EMAIL (central +
--    e-mail ao titular, autorizado pelo dono em 2026-11-24). A restrição é
--    recriada só com mais um valor; nenhuma regra existente muda.
ALTER TABLE "SaasCoupon" ADD COLUMN "remarketingReason" TEXT;
ALTER TABLE "SaasCoupon" ADD CONSTRAINT "SaasCoupon_remarketingReason_known" CHECK ("remarketingReason" IS NULL OR "remarketingReason" IN ('TRIAL_ENDING','TRIAL_ENDED','PAYMENT_PENDING','CANCELED','INACTIVE','ONBOARDING_ABANDONED'));

ALTER TABLE "SaasRecoveryRule" DROP CONSTRAINT "SaasRecoveryRule_channel";
ALTER TABLE "SaasRecoveryRule" ADD CONSTRAINT "SaasRecoveryRule_channel" CHECK ("channel" IN ('INTERNAL','INTERNAL_EMAIL'));
