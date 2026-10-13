-- Permissão de notificação por e-mail por usuário (User.emailNotifications).
-- Aditiva: coluna nova com default vazio — nenhuma linha existente é alterada.
-- Vazio = o usuário não recebe lembrete automático por e-mail até o admin
-- habilitar em Usuários (regra do proprietário, 2026-10-13). Sem backfill de
-- propósito: quem recebia antes passa a depender da permissão explícita.
ALTER TABLE "User" ADD COLUMN     "emailNotifications" TEXT[] DEFAULT ARRAY[]::TEXT[];
