-- Reversão da 022.2. Só vale com `SaasOfferDraft` vazia e sem liberação de
-- preço aprovado nem `effectiveFrom` gravados (registro só de inserção).
DROP TABLE "SaasOfferDraft";
ALTER TABLE "SaasOfferRelease" DROP COLUMN "effectiveFrom";

CREATE OR REPLACE FUNCTION saas_offer_release_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version record;
  stage text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE "id" = NEW."actorUserId"
      AND "isMasterAdmin" = true
      AND "active" = true
      AND "twoFactorEnabled" = true
      AND "kind"::text = 'HUMAN'
  ) THEN
    RAISE EXCEPTION 'saas_release_actor_not_authorized'
      USING ERRCODE = '42501';
  END IF;

  SELECT "limitsApproved", "publishedAt", "snapshot" INTO version
  FROM "SaasOfferVersion"
  WHERE "id" = NEW."offerVersionId" AND "productId" = NEW."productId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'saas_release_version_mismatch' USING ERRCODE = '23514';
  END IF;

  IF NEW."status" = 'released' THEN
    IF version."limitsApproved" IS NOT TRUE OR version."publishedAt" IS NULL THEN
      RAISE EXCEPTION 'saas_release_version_not_published' USING ERRCODE = '23514';
    END IF;
    stage := version."snapshot" #>> ARRAY['pricing', 'stage'];
    IF stage IS NOT NULL AND stage <> 'internal_test' THEN
      RAISE EXCEPTION 'saas_release_stage_not_allowed' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
