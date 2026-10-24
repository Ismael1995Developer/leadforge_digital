-- ClientIntegration guarda somente o vínculo estável Client -> Postiz Group.
-- A API key global continua no secret store/ambiente do servidor.
ALTER TYPE "IntegrationPlatform" ADD VALUE IF NOT EXISTS 'POSTIZ';
