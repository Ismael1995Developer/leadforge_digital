-- Reverte a Feature-020.4. Só use se nenhum cupom real foi gravado.
DROP TABLE IF EXISTS "SaasCoupon";
DROP TYPE IF EXISTS "SaasCouponStatus";
DROP TYPE IF EXISTS "SaasCouponType";
