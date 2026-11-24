-- Desfaz a Feature-058.4. Só desfaz se nenhuma regra usar INTERNAL_EMAIL.
ALTER TABLE "SaasRecoveryRule" DROP CONSTRAINT IF EXISTS "SaasRecoveryRule_channel";
ALTER TABLE "SaasRecoveryRule" ADD CONSTRAINT "SaasRecoveryRule_channel" CHECK ("channel" = 'INTERNAL');
ALTER TABLE "SaasCoupon" DROP CONSTRAINT IF EXISTS "SaasCoupon_remarketingReason_known";
ALTER TABLE "SaasCoupon" DROP COLUMN IF EXISTS "remarketingReason";
