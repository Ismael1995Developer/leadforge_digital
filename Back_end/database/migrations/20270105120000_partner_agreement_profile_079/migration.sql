-- Feature-079 — dados do parceiro, termo e situação "em negociação".
--
-- ADITIVA: colunas opcionais e um valor a mais no CHECK de situação. Nenhuma
-- linha muda. "Expirado" não é gravado: sai de "validUntil" na leitura.
--
-- Reversão: ver docs/features/Feature-079-convenios-gestao.md, seção 7.

ALTER TABLE "SaasPartnerAgreement"
    ADD COLUMN "category" TEXT,
    ADD COLUMN "coverage" TEXT,
    ADD COLUMN "cnpj" TEXT,
    ADD COLUMN "contactName" TEXT,
    ADD COLUMN "contactEmail" TEXT,
    ADD COLUMN "contactPhone" TEXT,
    ADD COLUMN "website" TEXT,
    ADD COLUMN "internalNotes" TEXT,
    ADD COLUMN "logoPath" TEXT,
    ADD COLUMN "documentPath" TEXT,
    ADD COLUMN "documentName" TEXT;

ALTER TABLE "SaasPartnerAgreement"
    DROP CONSTRAINT "SaasPartnerAgreement_status_check",
    ADD CONSTRAINT "SaasPartnerAgreement_status_check"
        CHECK ("status" IN ('NEGOTIATION', 'ACTIVE', 'PAUSED', 'ENDED')),
    ADD CONSTRAINT "SaasPartnerAgreement_category_check"
        CHECK ("category" IS NULL OR "category" IN ('institutional', 'young_lawyers', 'educational', 'commercial', 'association', 'other')),
    ADD CONSTRAINT "SaasPartnerAgreement_coverage_check"
        CHECK ("coverage" IS NULL OR "coverage" IN ('municipal', 'state', 'national')),
    ADD CONSTRAINT "SaasPartnerAgreement_cnpj_check"
        CHECK ("cnpj" IS NULL OR "cnpj" ~ '^[0-9]{14}$'),
    ADD CONSTRAINT "SaasPartnerAgreement_document_check"
        CHECK (("documentPath" IS NULL) = ("documentName" IS NULL));
