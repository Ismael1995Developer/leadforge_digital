-- Fechamento mensal que fecha sozinho: com o rascunho mensal ligado, o cron
-- também finaliza e lança a conta a receber. Aditiva, com default false:
-- espaços que hoje só geram rascunho continuam exatamente como estão até
-- alguém ligar a opção.
-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "hourlyBillingMonthlyAutoInvoice" BOOLEAN NOT NULL DEFAULT false;
