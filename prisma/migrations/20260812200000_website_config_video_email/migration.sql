-- Estende o singleton de configuração pública do site (tabela
-- "ProvaSocialStats", já usada em Comercial > Website) com o vídeo de
-- demonstração da LP WhatsApp IA e o toggle de notificação por e-mail dos
-- formulários de contato. 100% aditivo, com defaults que preservam o
-- comportamento atual (vídeo vazio = placeholder já existente;
-- notifyEmailOnContact=true = e-mail continua sendo enviado como hoje).

-- AlterTable
ALTER TABLE "ProvaSocialStats" ADD COLUMN     "videoDemoUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "videoDemoTitle" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "notifyEmailOnContact" BOOLEAN NOT NULL DEFAULT true;
