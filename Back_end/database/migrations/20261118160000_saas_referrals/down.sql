-- Reverte a Feature-021.6. Só use se nenhuma indicação real foi gravada.
DROP TABLE IF EXISTS "SaasReferralAttribution";
DROP TABLE IF EXISTS "SaasReferralCode";
DROP TYPE IF EXISTS "SaasReferralStatus";
DROP TYPE IF EXISTS "SaasReferralKind";
