DROP INDEX IF EXISTS "SaasNpsResponse_productKey_createdAt_idx";
ALTER TABLE "SaasNpsResponse"
  DROP COLUMN IF EXISTS "surveyId", DROP COLUMN IF EXISTS "kind",
  DROP COLUMN IF EXISTS "trigger", DROP COLUMN IF EXISTS "productKey",
  DROP COLUMN IF EXISTS "packageCode";
DROP TABLE IF EXISTS "SaasSurvey";
