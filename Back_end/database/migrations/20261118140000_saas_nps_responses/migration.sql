-- Feature-021.3 — pesquisa de satisfação (NPS) do cliente SaaS. Aditiva.
CREATE TABLE "SaasNpsResponse" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "quarter" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "comment" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasNpsResponse_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasNpsResponse_score_check" CHECK ("score" >= 0 AND "score" <= 10)
);

CREATE UNIQUE INDEX "SaasNpsResponse_userId_quarter_key"
  ON "SaasNpsResponse"("userId", "quarter");
CREATE INDEX "SaasNpsResponse_organizationId_createdAt_idx"
  ON "SaasNpsResponse"("organizationId", "createdAt");

ALTER TABLE "SaasNpsResponse"
  ADD CONSTRAINT "SaasNpsResponse_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
