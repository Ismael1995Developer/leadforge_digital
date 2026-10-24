-- ============================================================================
-- E0 — Inventário de identidade e tenants para os Tickets (SOMENTE LEITURA)
-- PROJETO FUTURO: nao executar nesta fase (decisao do proprietario de 2026-09-21).
-- Os Tickets MyFamily seguem single-tenant. Ver docs/PLANO-EVOLUCAO-SAAS.md.
-- Ver docs/tickets-multitenant-e0-e1.md e docs/auditoria-tickets-multitenant-2026-09-21.md
--
-- Como rodar (quem opera o banco, no banco que quiser inventariar):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/tickets-multitenant-e0.sql
--
-- Garantias:
--   * A transação abaixo é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só seleciona ids, papéis, datas e contagens. Nenhuma senha, e-mail,
--     telefone ou conteúdo de chamado.
--   * Nada aqui foi executado em produção, na VPS ou em leadforge_dev pelo
--     agente que o escreveu. O teste de integração só o roda em banco _test/_ci.
--
-- Cada consulta é independente e termina com ponto e vírgula no fim da linha.
-- Não use ponto e vírgula dentro de comentários: o teste separa por ele.
-- ============================================================================

BEGIN TRANSACTION READ ONLY;

-- Q01 — Tenants e o tamanho do vínculo de cada um.
-- Esperado hoje: um tenant (o padrão), com todos os usuários vinculados.
-- Compare o id do tenant padrão com o valor de DEFAULT_TENANT_ID do ambiente.
SELECT t.id, t.slug, t.active, t."createdAt",
       count(m.id) FILTER (WHERE m.active)                       AS vinculos_ativos,
       count(m.id) FILTER (WHERE NOT m.active)                   AS vinculos_inativos,
       count(m.id) FILTER (WHERE m.active AND m.role = 'owner')  AS donos_ativos
FROM "Tenant" t
LEFT JOIN "TenantMembership" m ON m."tenantId" = t.id
GROUP BY t.id
ORDER BY t."createdAt";

-- Q02 — Panorama dos usuários.
-- papel_fora_do_vocabulario deve ser 0 (o código só conhece admin e colaborador).
SELECT count(*)                                              AS total,
       count(*) FILTER (WHERE active)                        AS ativos,
       count(*) FILTER (WHERE "isMasterAdmin")               AS masters,
       count(*) FILTER (WHERE role = 'admin')                AS admins,
       count(*) FILTER (WHERE role = 'colaborador')          AS colaboradores,
       count(*) FILTER (WHERE role NOT IN ('admin', 'colaborador')) AS papel_fora_do_vocabulario
FROM "User";

-- Q03 — Usuários LEGADOS: nenhuma linha de vínculo, nunca.
-- São os que o backfill (M1) alcançaria. Sem e-mail de propósito: identifique
-- pelo id. Quem tem lastLoginAt recente está em uso.
SELECT u.id, u.role, u.active, u."isMasterAdmin", u."createdAt", u."lastLoginAt"
FROM "User" u
WHERE NOT EXISTS (
  SELECT 1 FROM "TenantMembership" m WHERE m."userId" = u.id
)
ORDER BY u."createdAt";

-- Q04 — Usuários cujos vínculos estão TODOS revogados (há linha, nenhuma ativa).
-- O backfill NUNCA pode tocar nestes. Nenhum código do sistema revoga vínculo,
-- então toda linha aqui veio de edição manual: confirme se foi intencional.
SELECT u.id, u.role, u.active, m."tenantId", m.role AS papel_no_tenant,
       m."updatedAt" AS revogado_em
FROM "User" u
JOIN "TenantMembership" m ON m."userId" = u.id
WHERE NOT EXISTS (
  SELECT 1 FROM "TenantMembership" a WHERE a."userId" = u.id AND a.active
)
ORDER BY m."updatedAt" DESC;

-- Q05 — Usuários com vínculo ATIVO em mais de um tenant.
-- O JWT escolhe o vínculo mais antigo e o papel de admin é global (auditoria F8).
SELECT m."userId", count(*) AS tenants_ativos,
       array_agg(m."tenantId" ORDER BY m."createdAt") AS tenants
FROM "TenantMembership" m
JOIN "Tenant" t ON t.id = m."tenantId" AND t.active
WHERE m.active
GROUP BY m."userId"
HAVING count(*) > 1;

-- Q06 — Vínculos ativos que contradizem o resto: usuário desligado ou tenant inativo.
SELECT m."tenantId", m."userId", u.active AS usuario_ativo, t.active AS tenant_ativo
FROM "TenantMembership" m
JOIN "User" u ON u.id = m."userId"
JOIN "Tenant" t ON t.id = m."tenantId"
WHERE m.active AND (NOT u.active OR NOT t.active);

-- Q07 — Tenants ativos SEM nenhum dono ativo.
-- Sem dono, só o Master alcança Configurações (aprovadores, avisos) daquele tenant.
SELECT t.id, t.slug
FROM "Tenant" t
WHERE t.active
  AND NOT EXISTS (
    SELECT 1
    FROM "TenantMembership" m
    JOIN "User" u ON u.id = m."userId"
    WHERE m."tenantId" = t.id AND m.active AND m.role = 'owner' AND u.active
  );

-- Q08 — Chamados por tenant e espaço.
-- Esperado: tudo no tenant padrão. tenant_inexistente = true é resíduo: decida
-- sobre ele ANTES da etapa do portal (E3). Ticket.tenantId não tem chave estrangeira.
SELECT k."tenantId", k.space,
       count(*)                                        AS chamados,
       count(*) FILTER (WHERE k."deletedAt" IS NOT NULL) AS excluidos,
       min(k."createdAt")                              AS primeiro,
       max(k."createdAt")                              AS ultimo,
       bool_or(t.id IS NULL)                           AS tenant_inexistente
FROM "Ticket" k
LEFT JOIN "Tenant" t ON t.id = k."tenantId"
GROUP BY k."tenantId", k.space
ORDER BY 1, 2;

-- Q09 — Configurações que a triagem e o portal leem, por tenant e espaço.
-- Se o limite financeiro, o aprovador e os avisos estão TODOS no mesmo tenant
-- dos chamados (Q08), a etapa da triagem (E6) não muda comportamento nenhum.
SELECT 'TicketApproverConfig' AS tabela, "tenantId", space, count(*) AS linhas
FROM "TicketApproverConfig" GROUP BY 2, 3
UNION ALL
SELECT 'TicketNotificationConfig', "tenantId", space, count(*)
FROM "TicketNotificationConfig" GROUP BY 2, 3
UNION ALL
SELECT 'PricingSettings', "tenantId", space, count(*)
FROM "PricingSettings" GROUP BY 2, 3
UNION ALL
SELECT 'SpaceBrand', "tenantId", space, count(*)
FROM "SpaceBrand" GROUP BY 2, 3
ORDER BY 1, 2, 3;

-- Q10 — Notificações de chamado por tenant, e quantas pertencem a quem NÃO tem
-- vínculo ativo naquele tenant (a etapa do sino, E4, passará a recusá-las).
SELECT n."tenantId",
       count(*) AS notificacoes,
       count(*) FILTER (WHERE NOT EXISTS (
         SELECT 1 FROM "TenantMembership" m
         WHERE m."userId" = n."userId" AND m."tenantId" = n."tenantId" AND m.active
       )) AS destinatario_sem_vinculo_ativo
FROM "Notification" n
WHERE n.type LIKE 'ticket.%'
GROUP BY n."tenantId"
ORDER BY 1;

-- Q11 — Quantos usuários o aviso de chamado (sino) alcança, e quantos ficam de
-- fora só por falta de vínculo (auditoria F6). Regra copiada de resolveTicketTeam:
-- ativo, admin OU com o espaço liberado, E vínculo ativo no tenant.
-- Edite o CTE "alvo" para o tenant e o espaço que quiser conferir.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
)
SELECT
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM "TenantMembership" m, alvo
    WHERE m."userId" = u.id AND m."tenantId" = alvo.tenant_id AND m.active
  )) AS recebem,
  count(*) FILTER (WHERE NOT EXISTS (
    SELECT 1 FROM "TenantMembership" m, alvo
    WHERE m."userId" = u.id AND m."tenantId" = alvo.tenant_id AND m.active
  )) AS ficam_de_fora_sem_vinculo
FROM "User" u, alvo
WHERE u.active AND (u.role = 'admin' OR alvo.espaco = ANY (u.spaces));

ROLLBACK;
