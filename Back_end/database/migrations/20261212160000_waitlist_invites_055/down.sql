ALTER TABLE "SaasWaitlistEntry" DROP CONSTRAINT IF EXISTS "SaasWaitlistEntry_inviteBatchId_fkey";
ALTER TABLE "SaasWaitlistEntry" DROP COLUMN IF EXISTS "inviteBatchId", DROP COLUMN IF EXISTS "invitedAt";
DROP TABLE IF EXISTS "SaasWaitlistInviteBatch";
