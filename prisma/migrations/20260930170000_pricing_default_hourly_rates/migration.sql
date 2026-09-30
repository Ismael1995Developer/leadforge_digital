-- Valores padrão por hora, independentes: Projeto e Chamado. Aditiva e
-- nullable, sem default: registros existentes ficam "não configurado" e o
-- comportamento atual (BillableRate SPACE) continua valendo até alguém salvar.
-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "projectHourlyRateCents" INTEGER,
ADD COLUMN     "ticketHourlyRateCents" INTEGER;

-- Centavos nunca negativos.
ALTER TABLE "PricingSettings" ADD CONSTRAINT "PricingSettings_projectHourlyRateCents_check" CHECK ("projectHourlyRateCents" IS NULL OR "projectHourlyRateCents" >= 0);
ALTER TABLE "PricingSettings" ADD CONSTRAINT "PricingSettings_ticketHourlyRateCents_check" CHECK ("ticketHourlyRateCents" IS NULL OR "ticketHourlyRateCents" >= 0);
