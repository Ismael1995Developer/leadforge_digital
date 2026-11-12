-- Reversão da 022.4: só vale sem vínculo gravado.
DROP TRIGGER saas_subscription_external_once ON "SaasSubscription";
DROP FUNCTION saas_subscription_external_once();
ALTER TABLE "SaasSubscription" DROP CONSTRAINT "SaasSubscription_external_pair";
DROP INDEX "SaasSubscription_external_key";
ALTER TABLE "SaasSubscription"
  DROP COLUMN "externalProvider",
  DROP COLUMN "externalSubscriptionId";
