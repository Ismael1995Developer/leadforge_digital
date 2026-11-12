-- Feature-022.4 — vínculo da assinatura SaaS com a assinatura recorrente do
-- provedor (Mercado Pago). Aditiva: colunas nulas; nada existente muda.

ALTER TABLE "SaasSubscription"
  ADD COLUMN "externalProvider" TEXT,
  ADD COLUMN "externalSubscriptionId" TEXT;

-- Uma assinatura do provedor pertence a uma só assinatura SaaS.
CREATE UNIQUE INDEX "SaasSubscription_external_key"
  ON "SaasSubscription" ("externalProvider", "externalSubscriptionId")
  WHERE "externalSubscriptionId" IS NOT NULL;

ALTER TABLE "SaasSubscription"
  ADD CONSTRAINT "SaasSubscription_external_pair"
  CHECK (("externalProvider" IS NULL) = ("externalSubscriptionId" IS NULL));

-- Gravado uma vez: depois de definido, o vínculo não muda nem some.
CREATE OR REPLACE FUNCTION saas_subscription_external_once()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."externalSubscriptionId" IS NOT NULL
    AND (NEW."externalSubscriptionId" IS DISTINCT FROM OLD."externalSubscriptionId"
      OR NEW."externalProvider" IS DISTINCT FROM OLD."externalProvider")
  THEN
    RAISE EXCEPTION 'saas_subscription_external_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_subscription_external_once
  BEFORE UPDATE ON "SaasSubscription"
  FOR EACH ROW EXECUTE FUNCTION saas_subscription_external_once();
