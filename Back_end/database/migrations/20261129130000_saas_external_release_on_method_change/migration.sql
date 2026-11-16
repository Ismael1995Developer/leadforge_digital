-- Feature-033.A2: o vínculo com a assinatura do provedor continua imutável, com
-- UMA exceção: pode ser solto (os dois campos viram NULL) na mesma atualização
-- que troca a forma de pagamento (saindo do cartão recorrente, depois de a
-- assinatura ter sido cancelada no provedor). Voltar ao cartão cria uma
-- assinatura nova; o identificador antigo continua nas tentativas e no evento
-- da troca. Qualquer outra mudança segue proibida.
CREATE OR REPLACE FUNCTION saas_subscription_external_once()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."externalSubscriptionId" IS NOT NULL
    AND (NEW."externalSubscriptionId" IS DISTINCT FROM OLD."externalSubscriptionId"
      OR NEW."externalProvider" IS DISTINCT FROM OLD."externalProvider")
    AND NOT (
      NEW."externalSubscriptionId" IS NULL
      AND NEW."externalProvider" IS NULL
      AND NEW."paymentMethod" IS DISTINCT FROM OLD."paymentMethod"
    )
  THEN
    RAISE EXCEPTION 'saas_subscription_external_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
