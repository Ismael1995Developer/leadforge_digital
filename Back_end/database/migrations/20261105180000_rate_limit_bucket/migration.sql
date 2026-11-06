-- Contador compartilhado entre processos (SEC-004).
-- Reversão, só quando não houver dependência:
--   DROP INDEX IF EXISTS "RateLimitBucket_resetAt_idx";
--   DROP TABLE IF EXISTS "RateLimitBucket";

CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");
