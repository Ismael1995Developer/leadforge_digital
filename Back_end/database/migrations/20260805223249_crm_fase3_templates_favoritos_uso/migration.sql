-- AlterTable
ALTER TABLE "MessageTemplate" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "favorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "usageCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "MessageTemplate_tenantId_space_active_favorite_idx" ON "MessageTemplate"("tenantId", "space", "active", "favorite");

