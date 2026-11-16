-- Feature-033.A2: forma de pagamento da assinatura SaaS (crédito recorrente, débito, Pix).
-- Aditiva: assinaturas e tentativas existentes ficam `credit_card` (o que já eram).
CREATE TYPE "SaasPaymentMethod" AS ENUM ('credit_card', 'debit_card', 'pix');

ALTER TABLE "SaasSubscription"
  ADD COLUMN "paymentMethod" "SaasPaymentMethod" NOT NULL DEFAULT 'credit_card';

ALTER TABLE "SaasPaymentAttempt"
  ADD COLUMN "paymentMethod" "SaasPaymentMethod" NOT NULL DEFAULT 'credit_card',
  ADD COLUMN "checkoutUrl" TEXT,
  ADD COLUMN "pixQrCode" TEXT,
  ADD COLUMN "pixQrCodeBase64" TEXT,
  ADD COLUMN "expiresAt" TIMESTAMP(3);
