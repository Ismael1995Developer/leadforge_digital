-- Feature-064: manutenção programada como tipo de anúncio. Aditiva: um valor
-- novo no enum e quatro colunas nullable ou com padrão; registros atuais não
-- mudam.
-- AlterEnum
ALTER TYPE "SaasAnnouncementKind" ADD VALUE 'MAINTENANCE';

-- AlterTable
ALTER TABLE "SaasAnnouncement" ADD COLUMN     "maintenanceEndsAt" TIMESTAMP(3),
ADD COLUMN     "maintenanceStartsAt" TIMESTAMP(3),
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "showPopup" BOOLEAN NOT NULL DEFAULT true;
