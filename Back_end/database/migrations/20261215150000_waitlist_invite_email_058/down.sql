-- Desfaz a Feature-058.5 (marca do e-mail de convite).
ALTER TABLE "SaasWaitlistEntry" DROP COLUMN IF EXISTS "inviteEmailSentAt";
