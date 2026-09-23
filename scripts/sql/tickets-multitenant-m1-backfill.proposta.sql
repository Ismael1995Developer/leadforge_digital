-- ============================================================================
-- M1 — PROPOSTA de backfill de TenantMembership. NÃO APLICADA. NÃO É MIGRATION.
-- PROJETO FUTURO: nao executar nesta fase (decisao do proprietario de 2026-09-21).
-- Os Tickets MyFamily seguem single-tenant. Ver docs/PLANO-EVOLUCAO-SAAS.md.
-- Ver docs/tickets-multitenant-e0-e1.md ("M1 — a decidir").
--
-- O que faz: cria UM vínculo para cada usuário que nunca teve nenhuma linha de
-- vínculo (os "legados" da consulta Q03 do E0), no tenant que você informar.
--
-- O que NUNCA faz:
--   * restaurar vínculo revogado: quem tem qualquer linha de vínculo, ativa ou
--     não, é ignorado. Só existe INSERT, com DO NOTHING no conflito.
--   * alterar ou apagar linha existente.
--   * promover ninguém: o papel é sempre "member" (o mesmo efeito que o legado
--     já tem hoje: sem vínculo, ninguém é dono da conta).
--
-- Decisões que dependem de você (E0): o tenant abaixo, e se todos os usuários
-- de Q03 devem mesmo entrar nele. Os vínculos nascem ATIVOS mesmo para conta
-- desligada: quem barra o login é User.active, e vínculo inativo significa
-- "revogado".
--
-- Como usar:
--   1. Substitua <TENANT_ID> pelo tenant real (todas as ocorrências). Sem
--      substituir, a chave estrangeira recusa o INSERT quando há legado a
--      vincular, e o ensaio termina em ROLLBACK de qualquer modo.
--   2. Rode COMO ESTÁ. Termina em ROLLBACK: é um ensaio, mostra quantos
--      vínculos criaria e desfaz tudo.
--   3. Só depois de conferir o número contra Q03, troque o ROLLBACK final por
--      COMMIT — e faça isso como migration revisada, não à mão em produção.
--
-- Não use ponto e vírgula dentro de comentários.
-- ============================================================================

BEGIN;

WITH criados AS (
  INSERT INTO "TenantMembership" ("id", "tenantId", "userId", "role", "active", "createdAt", "updatedAt")
  SELECT 'tm_' || substr(md5('<TENANT_ID>:' || u."id"), 1, 24),
         '<TENANT_ID>',
         u."id",
         'member',
         true,
         now(),
         now()
  FROM "User" u
  WHERE NOT EXISTS (
    SELECT 1 FROM "TenantMembership" m WHERE m."userId" = u."id"
  )
  ON CONFLICT ("tenantId", "userId") DO NOTHING
  RETURNING "userId"
)
SELECT count(*) AS vinculos_criados FROM criados;

ROLLBACK;
