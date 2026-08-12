-- CreateTable
CREATE TABLE "ProvaSocialStats" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "negociosAtendidos" TEXT NOT NULL DEFAULT '',
    "leadsProcessados" TEXT NOT NULL DEFAULT '',
    "tempoRespostaMedio" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProvaSocialStats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProvaSocialStats_tenantId_key" ON "ProvaSocialStats"("tenantId" ASC);
