-- Só desfaz se nenhum lançamento `loyalty_*` existir (o livro é histórico).
ALTER TABLE "SaasCreditLedgerEntry" DROP CONSTRAINT IF EXISTS "SaasCreditLedgerEntry_kind_known";
ALTER TABLE "SaasCreditLedgerEntry" DROP CONSTRAINT IF EXISTS "SaasCreditLedgerEntry_sign_matches_kind";
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_kind_known" CHECK ("kind" IN ('referral_reward', 'referral_reversal', 'charge_applied', 'charge_restored', 'adjustment'));
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_sign_matches_kind" CHECK (
  ("kind" IN ('referral_reward', 'charge_restored') AND "amountCents" > 0) OR
  ("kind" IN ('referral_reversal', 'charge_applied') AND "amountCents" < 0) OR
  ("kind" = 'adjustment')
);
DROP TABLE IF EXISTS "SaasLoyaltyReward";
DROP TABLE IF EXISTS "SaasLoyaltyProgram";
