-- Feature-074.3: intenção do cadastro gravada pelo servidor no rascunho.
-- "trial" = Testar grátis; "purchase" = Assinar. Nulo = rascunho anterior,
-- tratado como compra (comportamento de sempre). Aditiva, sem backfill.
ALTER TABLE "SaasSignupDraft" ADD COLUMN "intent" TEXT;
