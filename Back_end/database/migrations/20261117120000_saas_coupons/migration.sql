-- Feature-020.4 — cupons de desconto de plano do SaaS.
--
-- Aditiva: dois enums e uma tabela nova; nada existente muda. Não é o `Coupon`
-- da agência. O código é único entre os não apagados (índice parcial, só aqui:
-- o Prisma não o declara), então um código apagado pode ser reaproveitado.

CREATE TYPE "SaasCouponType" AS ENUM ('PERCENT', 'FIXED');
CREATE TYPE "SaasCouponStatus" AS ENUM ('ACTIVE', 'PAUSED');

CREATE TABLE "SaasCoupon" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "discountType" "SaasCouponType" NOT NULL,
  "discountValue" INTEGER NOT NULL,
  "packages" TEXT[],
  "products" TEXT[],
  "durationCycles" INTEGER NOT NULL DEFAULT 1,
  "validFrom" TIMESTAMP(3),
  "validUntil" TIMESTAMP(3),
  "usageLimit" INTEGER,
  "usageCount" INTEGER NOT NULL DEFAULT 0,
  "status" "SaasCouponStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),

  CONSTRAINT "SaasCoupon_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasCoupon_discountValue_check" CHECK (
    ("discountType" = 'PERCENT' AND "discountValue" BETWEEN 1 AND 90)
    OR ("discountType" = 'FIXED' AND "discountValue" BETWEEN 1 AND 10000000)
  ),
  CONSTRAINT "SaasCoupon_durationCycles_check" CHECK ("durationCycles" BETWEEN 1 AND 24),
  CONSTRAINT "SaasCoupon_usage_check" CHECK ("usageCount" >= 0 AND ("usageLimit" IS NULL OR "usageLimit" >= 1))
);

CREATE INDEX "SaasCoupon_status_deletedAt_idx"
  ON "SaasCoupon"("status", "deletedAt");

CREATE UNIQUE INDEX "SaasCoupon_code_active_key"
  ON "SaasCoupon"("code") WHERE "deletedAt" IS NULL;
