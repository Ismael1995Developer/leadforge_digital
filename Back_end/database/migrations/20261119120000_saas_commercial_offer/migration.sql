-- Feature-022.2 — oferta comercial: vigência da liberação, rascunho e liberação
-- de preço aprovado. Aditiva: nenhuma versão, liberação ou assinatura muda.

-- 1) Vigência da liberação (nula = vale na hora).
ALTER TABLE "SaasOfferRelease" ADD COLUMN "effectiveFrom" TIMESTAMP(3);

-- 2) Rascunho da próxima versão: um por produto, sem efeito até publicar.
CREATE TABLE "SaasOfferDraft" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "baseVersionId" TEXT NOT NULL,
    "patch" JSONB NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'internal_test',
    "effectiveFrom" TIMESTAMP(3),
    "reason" TEXT,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasOfferDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasOfferDraft_productId_key" ON "SaasOfferDraft"("productId");
ALTER TABLE "SaasOfferDraft" ADD CONSTRAINT "SaasOfferDraft_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasOfferDraft" ADD CONSTRAINT "SaasOfferDraft_baseVersionId_fkey" FOREIGN KEY ("baseVersionId") REFERENCES "SaasOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasOfferDraft"
  ADD CONSTRAINT "SaasOfferDraft_stage_known" CHECK ("stage" IN ('internal_test', 'approved'));

-- 3) Preço comercial aprovado passa a poder ser liberado ao cadastro. A
--    confirmação explícita é do serviço (e fica na trilha); o banco segue
--    conferindo o autor (Master humano com 2FA) e a versão publicada.
CREATE OR REPLACE FUNCTION saas_offer_release_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version record;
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
  END IF;
  RETURN NEW;
END;
$$;
