-- Feature-078 — convênios (ex.: caixas de assistência e seccionais da OAB).
--
-- ADITIVA: duas tabelas novas e uma coluna opcional. Nada existente muda; os
-- gatilhos `saas_promotion_immutable` e das cobranças ficam como estão.
--
-- * "SaasPartnerAgreement": o convênio e as suas regras (JSON validado no
--   servidor por `saas-agreements/rules.ts`). O desconto usa um "SaasCoupon"
--   próprio, para passar pelo mesmo caminho de cobrança dos cupons.
-- * "SaasPartnerAgreementRedemption": a adesão de uma organização, com as
--   condições CONGELADAS (`terms`). De OAB e CPF só o HMAC é gravado.
-- * Unicidades parciais (o Prisma não as declara) ignoram adesão rejeitada:
--   rejeitar libera a OAB e o CPF para o verdadeiro titular.

CREATE TABLE "SaasPartnerAgreement" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "partnerName" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "couponId" TEXT,
    "rules" JSONB NOT NULL,
    "approvalMode" TEXT NOT NULL DEFAULT 'discount_after_approval',
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "usageLimit" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasPartnerAgreement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasPartnerAgreement_code_check" CHECK ("code" ~ '^[A-Z0-9_-]{3,30}$'),
    CONSTRAINT "SaasPartnerAgreement_rules_check" CHECK (jsonb_typeof("rules") = 'array'),
    CONSTRAINT "SaasPartnerAgreement_approvalMode_check" CHECK ("approvalMode" IN ('auto', 'discount_after_approval')),
    CONSTRAINT "SaasPartnerAgreement_status_check" CHECK ("status" IN ('ACTIVE', 'PAUSED', 'ENDED')),
    CONSTRAINT "SaasPartnerAgreement_usageLimit_check" CHECK ("usageLimit" IS NULL OR "usageLimit" >= 1),
    CONSTRAINT "SaasPartnerAgreement_window_check" CHECK ("validFrom" IS NULL OR "validUntil" IS NULL OR "validUntil" > "validFrom")
);

CREATE TABLE "SaasPartnerAgreementRedemption" (
    "id" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "holderName" TEXT,
    "oabUf" TEXT,
    "oabDigest" TEXT,
    "cpfDigest" TEXT,
    "keyVersion" INTEGER,
    "terms" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "benefitActive" BOOLEAN NOT NULL DEFAULT true,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasPartnerAgreementRedemption_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasPartnerAgreementRedemption_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected')),
    CONSTRAINT "SaasPartnerAgreementRedemption_source_check" CHECK ("source" IN ('trial', 'checkout')),
    CONSTRAINT "SaasPartnerAgreementRedemption_oabUf_check" CHECK ("oabUf" IS NULL OR "oabUf" ~ '^[A-Z]{2}$'),
    CONSTRAINT "SaasPartnerAgreementRedemption_digests_check" CHECK (
        ("oabDigest" IS NULL OR "oabDigest" ~ '^[0-9a-f]{64}$')
        AND ("cpfDigest" IS NULL OR "cpfDigest" ~ '^[0-9a-f]{64}$')
        AND (("oabDigest" IS NULL AND "cpfDigest" IS NULL) OR "keyVersion" >= 1)
    )
);

ALTER TABLE "SaasSignupDraft" ADD COLUMN "agreementCode" TEXT;

CREATE UNIQUE INDEX "SaasPartnerAgreement_code_key" ON "SaasPartnerAgreement"("code");
CREATE UNIQUE INDEX "SaasPartnerAgreement_couponId_key" ON "SaasPartnerAgreement"("couponId");
CREATE INDEX "SaasPartnerAgreement_productId_status_idx" ON "SaasPartnerAgreement"("productId", "status");
CREATE INDEX "SaasPartnerAgreementRedemption_agreementId_status_idx" ON "SaasPartnerAgreementRedemption"("agreementId", "status");
CREATE INDEX "SaasPartnerAgreementRedemption_organizationId_productId_idx" ON "SaasPartnerAgreementRedemption"("organizationId", "productId");

CREATE UNIQUE INDEX "SaasPartnerAgreementRedemption_oab_live_key"
    ON "SaasPartnerAgreementRedemption"("agreementId", "oabDigest")
    WHERE "status" <> 'rejected' AND "oabDigest" IS NOT NULL;
CREATE UNIQUE INDEX "SaasPartnerAgreementRedemption_cpf_live_key"
    ON "SaasPartnerAgreementRedemption"("agreementId", "cpfDigest")
    WHERE "status" <> 'rejected' AND "cpfDigest" IS NOT NULL;
CREATE UNIQUE INDEX "SaasPartnerAgreementRedemption_org_live_key"
    ON "SaasPartnerAgreementRedemption"("organizationId", "productId")
    WHERE "status" <> 'rejected';

ALTER TABLE "SaasPartnerAgreement" ADD CONSTRAINT "SaasPartnerAgreement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasPartnerAgreement" ADD CONSTRAINT "SaasPartnerAgreement_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "SaasCoupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasPartnerAgreementRedemption" ADD CONSTRAINT "SaasPartnerAgreementRedemption_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "SaasPartnerAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasPartnerAgreementRedemption" ADD CONSTRAINT "SaasPartnerAgreementRedemption_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasPartnerAgreementRedemption" ADD CONSTRAINT "SaasPartnerAgreementRedemption_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
