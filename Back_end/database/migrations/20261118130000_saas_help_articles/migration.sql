-- Feature-021.2 — base de conhecimento do cliente SaaS. Aditiva: tabela nova.
CREATE TABLE "SaasHelpArticle" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "published" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),

  CONSTRAINT "SaasHelpArticle_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaasHelpArticle_published_deletedAt_category_sortOrder_idx"
  ON "SaasHelpArticle"("published", "deletedAt", "category", "sortOrder");
