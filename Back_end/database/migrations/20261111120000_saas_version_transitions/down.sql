-- Reversão manual da Feature-015.6.2 (não é executada pelo `migrate deploy`).
-- Só em banco descartável ou com `SaasVersionTransition` vazia e sem liberação
-- no canal `migration_target` (a restrição antiga só aceita `signup_default`;
-- o ALTER falha alto se houver linha). Depois, apagar a linha desta migration
-- em `_prisma_migrations`.
BEGIN;
DROP TABLE IF EXISTS "SaasVersionTransition";
DROP FUNCTION IF EXISTS saas_version_transition_insert_guard();
DROP FUNCTION IF EXISTS saas_version_transition_update_guard();
DROP TYPE IF EXISTS "SaasTransitionStatus";
ALTER TABLE "SaasOfferRelease" DROP CONSTRAINT IF EXISTS "SaasOfferRelease_channel_known";
ALTER TABLE "SaasOfferRelease"
  ADD CONSTRAINT "SaasOfferRelease_channel_known" CHECK ("channel" = 'signup_default');
COMMIT;
