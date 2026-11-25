-- Reversão manual (nunca aplicada por `migrate`): só em banco de teste.
DROP TRIGGER IF EXISTS saas_receipt_no_truncate ON "SaasReceipt";
DROP TRIGGER IF EXISTS saas_receipt_immutable ON "SaasReceipt";
DROP TABLE IF EXISTS "SaasReceipt";
