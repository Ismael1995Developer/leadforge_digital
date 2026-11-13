-- Feature-028.2 — Basic pago: o código interno `free` (o plano de entrada, exibido
-- como Basic/Essencial) passa a poder ser ASSINADO quando a versão da oferta
-- publica preço para ele. Só acrescenta o valor ao enum; versões e assinaturas
-- existentes não mudam, e `free` continua sem preço (gratuito) em toda versão que
-- não o precifica.
ALTER TYPE "SaasPackageCode" ADD VALUE IF NOT EXISTS 'free' BEFORE 'plus';
