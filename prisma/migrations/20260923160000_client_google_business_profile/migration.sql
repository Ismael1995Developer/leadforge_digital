-- Campo aditivo: URL do Perfil da Empresa no Google informada manualmente.
-- Sem backfill: o sistema nunca inventa uma URL a partir do nome do cliente.
ALTER TABLE "Client"
ADD COLUMN "googleBusinessProfile" TEXT;
