-- CreateTable
CREATE TABLE "TaskTag" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskTag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskTag_tenantId_space_idx" ON "TaskTag"("tenantId", "space");

-- CreateIndex
CREATE UNIQUE INDEX "TaskTag_tenantId_space_name_key" ON "TaskTag"("tenantId", "space", "name");
