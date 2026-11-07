-- Reversão manual da Feature-015.1 (não é executada pelo `migrate deploy`).
-- Só em banco descartável ou depois de conferir que as três tabelas estão
-- vazias. Remove exclusivamente o que esta migration criou; as funções
-- `saas_reject_mutation` e `saas_grant_version_matches` são anteriores e ficam.
-- Depois, apagar a linha desta migration em `_prisma_migrations`.
BEGIN;
DROP TABLE IF EXISTS "SaasBillingEvent";
DROP TABLE IF EXISTS "SaasCharge";
DROP TABLE IF EXISTS "SaasSubscription";
DROP FUNCTION IF EXISTS saas_charge_update_guard();
DROP FUNCTION IF EXISTS saas_charge_insert_guard();
DROP FUNCTION IF EXISTS saas_subscription_update_guard();
DROP FUNCTION IF EXISTS saas_subscription_insert_guard();
DROP TYPE IF EXISTS "SaasBillingEventSource";
DROP TYPE IF EXISTS "SaasChargeStatus";
DROP TYPE IF EXISTS "SaasBillingCycle";
DROP TYPE IF EXISTS "SaasSubscriptionStatus";
COMMIT;
