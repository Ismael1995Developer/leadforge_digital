-- Desfaz a Feature-058.3 (comunicado por e-mail).
ALTER TABLE "SaasBroadcast" DROP COLUMN IF EXISTS "sendEmail";
