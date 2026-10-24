-- ============================================================================
-- 5B.0 — Inventário do Bolten, do custo por provider e do Postiz (SOMENTE LEITURA)
-- Ver docs/architecture/provedores.md, seção "5B — convergência e custo".
--
-- Como rodar (quem opera o banco, no banco que quiser inventariar):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/provedores-5b0-inventario.sql
--
-- Pré-requisito: migrations até 20261019100000_provider_operation aplicadas
-- (a Q01 lista o que existe). Sem elas a consulta que lê a tabela falha e,
-- com ON_ERROR_STOP, o psql para ali — nada foi alterado.
--
-- Garantias:
--   * A transação abaixo é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, estados, datas, contagens e somas. Nenhum nome, e-mail,
--     telefone, id de projeto/conta externa nem conteúdo de publicação.
--   * Nada aqui foi executado em produção nem na VPS pelo agente que o
--     escreveu. O teste de integração só o roda em banco _test/_ci.
--   * O estágio do CRM aparece SÓ como indicativo (é projeção, nunca decide):
--     o estado de verdade do ciclo vem dos fatos, no relatório de shadow.
--
-- Cada consulta é independente e termina com ponto e vírgula no fim da linha.
-- Não use ponto e vírgula dentro de comentários: o teste separa por ele.
-- ============================================================================

BEGIN TRANSACTION READ ONLY;

-- Q01 — Migrations que o 5B pressupõe e as que ele traz.
-- Esperado antes do deploy do 5B: as quatro primeiras aplicadas e a última ausente.
SELECT m.migration_name, m.finished_at, m.rolled_back_at
FROM "_prisma_migrations" m
WHERE m.migration_name IN (
  '20261013180000_bolten_project_action',
  '20261015120000_external_addon_cost_accrual',
  '20261015130000_client_integration_link_event',
  '20261019100000_provider_operation',
  '20261020100000_external_addon_cost_accrual_provider'
)
ORDER BY m.migration_name;

-- Q02 — Ações Bolten (fila legada) por espaço e status.
SELECT a."tenantId", a.space, a.status, count(*) AS acoes,
       count(DISTINCT a."clientId") AS clientes,
       count(DISTINCT a."integrationId") AS vinculos
FROM "BoltenProjectAction" a
GROUP BY a."tenantId", a.space, a.status
ORDER BY a."tenantId", a.space, a.status;

-- Q03 — Ações Bolten por tipo e status, com a janela de datas.
-- DEACTIVATE vira SUSPEND e REACTIVATE vira REACTIVATE na cópia (5B.1.1).
SELECT a.action, a.status, a."cancelReason", count(*) AS acoes,
       min(a."requestedAt") AS primeira, max(a."requestedAt") AS ultima,
       min(a."appliedAt") AS primeira_aplicada, max(a."appliedAt") AS ultima_aplicada
FROM "BoltenProjectAction" a
GROUP BY a.action, a.status, a."cancelReason"
ORDER BY a.action, a.status, a."cancelReason";

-- Q04 — Espaços: onde existe Bolten (vínculo, ação, apuração).
SELECT s."tenantId", s.space,
       sum(s.vinculos_vivos) AS vinculos_vivos,
       sum(s.acoes) AS acoes,
       sum(s.linhas_apuracao) AS linhas_apuracao
FROM (
  SELECT ci."tenantId", ci.space, count(*) AS vinculos_vivos, 0 AS acoes, 0 AS linhas_apuracao
  FROM "ClientIntegration" ci
  WHERE ci.platform::text = 'BOLTEN' AND ci."deletedAt" IS NULL AND ci."externalId" IS NOT NULL
  GROUP BY ci."tenantId", ci.space
  UNION ALL
  SELECT a."tenantId", a.space, 0, count(*), 0
  FROM "BoltenProjectAction" a
  GROUP BY a."tenantId", a.space
  UNION ALL
  SELECT c."tenantId", c.space, 0, 0, count(*)
  FROM "ExternalAddonCostAccrual" c
  GROUP BY c."tenantId", c.space
) s
GROUP BY s."tenantId", s.space
ORDER BY s."tenantId", s.space;

-- Q05 — Pendências Bolten abertas, da mais antiga para a mais nova.
-- O operador confere cada uma antes da cópia: a cópia leva a pendência junto.
SELECT a.id, a."tenantId", a.space, a."clientId", a."dealId", a."integrationId",
       a.action, a.reason, a.sequence, a."requestedAt",
       floor(extract(epoch FROM (now() - a."requestedAt")) / 86400) AS dias_em_aberto
FROM "BoltenProjectAction" a
WHERE a.status = 'PENDING'
ORDER BY a."requestedAt", a.id;

-- Q06 — Invariante da fila legada: no máximo UMA pendência por cliente e por projeto.
-- Esperado: nenhuma linha. Linha aqui bloqueia a cópia daquele cliente.
SELECT 'cliente' AS chave, a."tenantId", a.space, a."clientId" AS referencia, count(*) AS pendentes
FROM "BoltenProjectAction" a
WHERE a.status = 'PENDING'
GROUP BY a."tenantId", a.space, a."clientId"
HAVING count(*) > 1
UNION ALL
SELECT 'projeto', a."tenantId", a.space, a."integrationId", count(*)
FROM "BoltenProjectAction" a
WHERE a.status = 'PENDING'
GROUP BY a."tenantId", a.space, a."integrationId", a."externalProjectId"
HAVING count(*) > 1;

-- Q07 — Competências apuradas: fechadas (lockedAt), conciliadas (reconciledAt), totais.
-- Competência fechada ou conciliada é imutável: a generalização não pode mudar estes números.
SELECT c."tenantId", c.space, c.competence,
       count(*) AS linhas,
       count(DISTINCT c."clientId") AS clientes,
       count(*) FILTER (WHERE c."lockedAt" IS NOT NULL) AS congeladas,
       count(*) FILTER (WHERE c."reconciledAt" IS NOT NULL) AS conciliadas,
       sum(c."forecastAmount") AS previsto,
       sum(c."realAmount") AS real,
       sum(c."offDays") AS dias_off,
       sum(c."activeDays") AS dias_ativos,
       count(*) FILTER (WHERE c."linkEstimated") AS vinculo_estimado,
       count(DISTINCT c."realPayableInvoiceId") AS contas_reais,
       CASE
         WHEN count(*) FILTER (WHERE c."reconciledAt" IS NULL) = 0 THEN 'CONCILIADO'
         WHEN count(*) FILTER (WHERE c."lockedAt" IS NULL) = 0 THEN 'FECHADO'
         ELSE 'EM_ANDAMENTO'
       END AS situacao
FROM "ExternalAddonCostAccrual" c
GROUP BY c."tenantId", c.space, c.competence
ORDER BY c."tenantId", c.space, c.competence;

-- Q08 — Períodos OFF reconstruídos das ações APLICADAS (mesma regra de buildBoltenOffPeriods).
-- Cada desativação aplicada abre o período e a reativação seguinte do MESMO projeto fecha.
-- desligado_ate nulo = segue desligado. O custo do Bolten não conta esses dias.
WITH aplicadas AS (
  SELECT a."tenantId", a.space, a."clientId", a."integrationId",
         a.action, a."appliedAt",
         lead(a.action) OVER w AS proxima_acao,
         lead(a."appliedAt") OVER w AS proxima_em,
         lag(a.action) OVER w AS acao_anterior
  FROM "BoltenProjectAction" a
  WHERE a.status = 'APPLIED' AND a."appliedAt" IS NOT NULL
  WINDOW w AS (PARTITION BY a."tenantId", a.space, a."clientId", a."externalProjectId"
               ORDER BY a."appliedAt", a.sequence)
)
SELECT p."tenantId", p.space, p."clientId", p."integrationId",
       p."appliedAt" AS desligado_desde,
       CASE WHEN p.proxima_acao = 'REACTIVATE_PROJECT' THEN p.proxima_em END AS desligado_ate,
       floor(extract(epoch FROM (
         coalesce(CASE WHEN p.proxima_acao = 'REACTIVATE_PROJECT' THEN p.proxima_em END, now())
         - p."appliedAt")) / 86400) AS dias
FROM aplicadas p
WHERE p.action = 'DEACTIVATE_PROJECT'
  AND (p.acao_anterior IS NULL OR p.acao_anterior <> 'DEACTIVATE_PROJECT')
ORDER BY p."tenantId", p.space, p."clientId", p."appliedAt";

-- Q09 — Linha do tempo embaralhada: confirmação com appliedAt anterior à anterior do projeto.
-- Esperado: nenhuma linha (a confirmação recusa). Linha aqui distorce os dias OFF.
WITH ordem AS (
  SELECT a.id, a."tenantId", a.space, a."clientId", a.sequence, a."appliedAt",
         lag(a."appliedAt") OVER (
           PARTITION BY a."tenantId", a.space, a."externalProjectId"
           ORDER BY a."confirmedAt", a."createdAt") AS anterior
  FROM "BoltenProjectAction" a
  WHERE a.status = 'APPLIED' AND a."appliedAt" IS NOT NULL
)
SELECT o.id, o."tenantId", o.space, o."clientId", o.sequence, o."appliedAt", o.anterior
FROM ordem o
WHERE o.anterior IS NOT NULL AND o."appliedAt" < o.anterior;

-- Q10 — Fila genérica (ProviderOperation) por plataforma, status, operação e execução.
SELECT o."tenantId", o.space, o.platform, o.status, o.kind, o."executionMode",
       count(*) AS operacoes,
       count(*) FILTER (WHERE o."outcomeUnknown") AS incertas,
       count(*) FILTER (WHERE o."escalatedAt" IS NOT NULL) AS escaladas
FROM "ProviderOperation" o
GROUP BY o."tenantId", o.space, o.platform, o.status, o.kind, o."executionMode"
ORDER BY o."tenantId", o.space, o.platform, o.status, o.kind;

-- Q11 — Cópia Bolten: o que já existe na fila genérica e o que colidiria.
-- Antes da 1ª cópia: copiadas = 0. colisoes = chave de dedup já usada por OUTRA operação.
SELECT count(*) AS legadas,
       count(o.id) AS copiadas,
       count(o.id) FILTER (
         WHERE o."clientId" <> a."clientId" OR o.sequence <> a.sequence
            OR o.kind::text <> CASE a.action WHEN 'DEACTIVATE_PROJECT' THEN 'SUSPEND' ELSE 'REACTIVATE' END
            OR o."requestedAt" <> a."requestedAt"
       ) AS colisoes,
       count(o.id) FILTER (WHERE o.status::text <> a.status::text) AS status_divergente
FROM "BoltenProjectAction" a
LEFT JOIN "ProviderOperation" o
  ON o."tenantId" = a."tenantId"
 AND o."dedupKey" = 'BOLTEN:' || a."clientId" || ':' || a.sequence;

-- Q12 — Clientes do ciclo de vida com Postiz vinculado, por estágio do CRM (indicativo).
-- Só estes são afetados pela pausa de publicação (5B.6). publica_pelo_postiz = opt-in ativo.
SELECT d."tenantId", d.space, st.slug AS estagio_crm,
       count(DISTINCT d."clientId") AS clientes,
       count(DISTINCT d."clientId") FILTER (
         WHERE ci.status = 'CONNECTED' AND ci.config ->> 'publishingProvider' = 'POSTIZ'
       ) AS publica_pelo_postiz
FROM "Deal" d
JOIN "PipelineStage" st ON st.id = d."stageId"
JOIN "ClientIntegration" ci
  ON ci."clientId" = d."clientId"
 AND ci.platform::text = 'POSTIZ'
 AND ci."deletedAt" IS NULL
 AND ci."externalId" IS NOT NULL
WHERE d."deletedAt" IS NULL
  AND st.slug IN ('teste_7_dias', 'aguardando_pagamento', 'ativo', 'carencia',
                  'somente_leitura', 'suspenso', 'cancelado')
GROUP BY d."tenantId", d.space, st.slug
ORDER BY d."tenantId", d.space, st.slug;

-- Q13 — Publicações Postiz AGENDADAS de clientes do ciclo, e quantas já venceram há mais de 24 h.
-- Vencida > 24 h ao reativar não sai sozinha: vai para revisão manual (5B.6.2).
SELECT st.slug AS estagio_crm,
       count(*) AS agendadas,
       count(*) FILTER (WHERE j."scheduledAt" < now() - interval '24 hours') AS vencidas_24h
FROM "SocialPublicationJob" j
JOIN "Deal" d ON d."clientId" = j."clientId" AND d."deletedAt" IS NULL
JOIN "PipelineStage" st ON st.id = d."stageId"
WHERE j.status = 'AGENDADO'
  AND st.slug IN ('teste_7_dias', 'aguardando_pagamento', 'ativo', 'carencia',
                  'somente_leitura', 'suspenso', 'cancelado')
  AND EXISTS (
    SELECT 1 FROM "ClientIntegration" ci
    WHERE ci."clientId" = j."clientId" AND ci.platform::text = 'POSTIZ'
      AND ci."deletedAt" IS NULL AND ci.status = 'CONNECTED'
      AND ci.config ->> 'publishingProvider' = 'POSTIZ'
  )
GROUP BY st.slug
ORDER BY st.slug;

-- Q14 — Catálogo de custo: add-ons por provider e modo de cobrança.
-- Provider sem perfil de custo no registry aparece como "custo não configurado", nunca zero.
-- grafia_divergente: o add-on só entra na apuração do provider quando o texto
-- do fornecedor é EXATAMENTE a chave (BOLTEN, POSTIZ) — esperado 0.
SELECT x."tenantId", x.space, upper(trim(x.provider)) AS provider, x."costBillingMode",
       x.active, count(*) AS addons,
       count(*) FILTER (WHERE x.provider <> upper(trim(x.provider))) AS grafia_divergente,
       sum(x."costAmount" * x."exchangeRateToBRL") AS custo_mensal_brl,
       sum(x."capacityUnits") AS capacidade
FROM "ExternalAddon" x
GROUP BY x."tenantId", x.space, upper(trim(x.provider)), x."costBillingMode", x.active
ORDER BY x."tenantId", x.space, provider, x."costBillingMode";

-- Q15 — Teste grátis com Bolten vinculado (decisão 3: o custo do teste passa a ser apurado).
-- Mede o impacto: só estes clientes ganham dias de custo que o 4D.2 não contava.
SELECT d."tenantId", d.space, d."clientId", d."trialStartedAt", d."trialEndsAt",
       jsonb_array_length(coalesce(d.metadata -> 'purchase' -> 'addons', '[]'::jsonb)) AS addons_da_compra
FROM "Deal" d
JOIN "ClientIntegration" ci
  ON ci."clientId" = d."clientId" AND ci.platform::text = 'BOLTEN'
 AND ci."externalId" IS NOT NULL
WHERE d."deletedAt" IS NULL
  AND d."trialStartedAt" IS NOT NULL
  AND jsonb_typeof(coalesce(d.metadata -> 'purchase' -> 'addons', '[]'::jsonb)) = 'array'
ORDER BY d."trialStartedAt" DESC;

-- Q16 — Divergência conhecida (decisão 1), estimada pelo estágio do CRM (indicativo):
-- reativação pendente de cliente em aguardando_pagamento ou somente_leitura.
-- No framework o projeto FICA OFF até o pagamento: a pendência seria cancelada.
SELECT a.id, a."tenantId", a.space, a."clientId", a.action, a."requestedAt", st.slug AS estagio_crm
FROM "BoltenProjectAction" a
JOIN "Deal" d ON d.id = a."dealId" AND d."deletedAt" IS NULL
JOIN "PipelineStage" st ON st.id = d."stageId"
WHERE a.status = 'PENDING'
  AND a.action = 'REACTIVATE_PROJECT'
  AND st.slug IN ('aguardando_pagamento', 'somente_leitura')
ORDER BY a."requestedAt";

-- Q17 — Add-ons do Postiz cuja chave carrega o nome do fornecedor.
-- Com o Postiz no registry, editar um destes passa a exigir chave neutra. Esperado: nenhuma.
SELECT x.id, x."tenantId", x.space, x."featureKey", x.active
FROM "ExternalAddon" x
WHERE upper(trim(x.provider)) = 'POSTIZ'
  AND regexp_replace(lower(x."featureKey"), '[^a-z0-9]', '', 'g') LIKE 'postiz%';

ROLLBACK;
