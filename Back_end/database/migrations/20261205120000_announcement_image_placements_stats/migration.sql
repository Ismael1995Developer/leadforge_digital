-- Feature-038.4: imagem, posições, cupom e métricas dos anúncios. Aditiva.
-- AlterTable
ALTER TABLE "SaasAnnouncement" ADD COLUMN     "couponCode" TEXT,
ADD COLUMN     "imagePath" TEXT,
ADD COLUMN     "placements" TEXT[];

-- CreateTable
CREATE TABLE "SaasAnnouncementStat" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SaasAnnouncementStat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasAnnouncementStat_announcementId_day_key" ON "SaasAnnouncementStat"("announcementId", "day");

-- AddForeignKey
ALTER TABLE "SaasAnnouncementStat" ADD CONSTRAINT "SaasAnnouncementStat_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "SaasAnnouncement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

