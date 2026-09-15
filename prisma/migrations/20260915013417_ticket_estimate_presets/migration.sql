-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "ticketEstimatePresetMinutes" INTEGER[] DEFAULT ARRAY[30, 60, 120, 180, 240]::INTEGER[];

