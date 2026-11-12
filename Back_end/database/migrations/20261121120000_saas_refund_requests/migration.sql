-- Feature-022.7 — pedidos de estorno (D4). Aditiva; nada existente muda.

CREATE TABLE "SaasRefundRequest" (
    "id" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "withinWithdrawal" BOOLEAN NOT NULL DEFAULT false,
    "requestedByUserId" TEXT NOT NULL,
    "requestedByKind" TEXT NOT NULL,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "executedAt" TIMESTAMP(3),
    "confirmedCents" INTEGER,
    "failureCode" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasRefundRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasRefundRequest_idempotencyKey_key" ON "SaasRefundRequest"("idempotencyKey");
CREATE INDEX "SaasRefundRequest_chargeId_status_idx" ON "SaasRefundRequest"("chargeId", "status");
CREATE INDEX "SaasRefundRequest_status_createdAt_idx" ON "SaasRefundRequest"("status", "createdAt");

ALTER TABLE "SaasRefundRequest" ADD CONSTRAINT "SaasRefundRequest_chargeId_subscriptionId_fkey" FOREIGN KEY ("chargeId", "subscriptionId") REFERENCES "SaasCharge"("id", "subscriptionId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasRefundRequest" ADD CONSTRAINT "SaasRefundRequest_subscriptionId_organizationId_fkey" FOREIGN KEY ("subscriptionId", "organizationId") REFERENCES "SaasSubscription"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasRefundRequest"
  ADD CONSTRAINT "SaasRefundRequest_status_known"
  CHECK ("status" IN ('requested', 'approved', 'executing', 'confirmed', 'failed', 'denied'));
ALTER TABLE "SaasRefundRequest"
  ADD CONSTRAINT "SaasRefundRequest_kind_known"
  CHECK ("requestedByKind" IN ('holder', 'master'));
ALTER TABLE "SaasRefundRequest"
  ADD CONSTRAINT "SaasRefundRequest_amount_positive" CHECK ("amountCents" > 0);
ALTER TABLE "SaasRefundRequest"
  ADD CONSTRAINT "SaasRefundRequest_reason_len" CHECK (length(btrim("reason")) >= 10);
-- Decisão sempre tem autor e data.
ALTER TABLE "SaasRefundRequest"
  ADD CONSTRAINT "SaasRefundRequest_decision_has_author"
  CHECK ("status" = 'requested' OR "decidedByUserId" IS NOT NULL AND "decidedAt" IS NOT NULL);

-- Uma solicitação viva por cobrança: clique duplo e dois Masters convergem.
CREATE UNIQUE INDEX "SaasRefundRequest_live_per_charge"
  ON "SaasRefundRequest" ("chargeId")
  WHERE "status" IN ('requested', 'approved', 'executing');

-- O pedido nunca é apagado; só avança de estado.
CREATE OR REPLACE FUNCTION saas_refund_request_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'saas_refund_request_immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW."chargeId" IS DISTINCT FROM OLD."chargeId"
    OR NEW."amountCents" IS DISTINCT FROM OLD."amountCents"
    OR NEW."requestedByUserId" IS DISTINCT FROM OLD."requestedByUserId"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_refund_request_identity' USING ERRCODE = '55000';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'requested' AND NEW."status" IN ('approved', 'denied'))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('executing', 'failed'))
    OR (OLD."status" = 'executing' AND NEW."status" IN ('confirmed', 'failed'))
    OR (OLD."status" = 'failed' AND NEW."status" IN ('executing'))
  ) THEN
    RAISE EXCEPTION 'saas_refund_request_transition: % -> %', OLD."status", NEW."status"
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_refund_request_guard
  BEFORE UPDATE OR DELETE ON "SaasRefundRequest"
  FOR EACH ROW EXECUTE FUNCTION saas_refund_request_guard();
