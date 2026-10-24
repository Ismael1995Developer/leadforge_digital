-- ============================================================================
-- Conciliação de horas do MyFamily — Jornada x Cobrança (SOMENTE LEITURA)
-- Fecha as pendências da auditoria das 8 falhas (F2, F3, F4, F5, F6 e F8).
--
-- Como rodar (quem opera o banco, no banco que quiser conferir):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/conciliacao-horas-myfamily.sql
-- Na VPS, com o arquivo copiado para lá:
--   docker exec -i leadforge_postgres psql -U leadforge -d leadforge -v ON_ERROR_STOP=1 < conciliacao-horas-myfamily.sql
--
-- Garantias:
--   * A transação abaixo é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só seleciona ids, códigos, datas, durações, valores e o nome do
--     colaborador. Nenhum e-mail, telefone, conteúdo de chamado ou de tarefa.
--   * Nada aqui foi executado em produção pelo agente que o escreveu. O teste
--     de integração só o roda em banco _test/_ci.
--
-- Parâmetros: o CTE "alvo" de cada consulta (tenant, espaço, período em datas
-- LOCAIS com fim exclusivo e o chamado do F2). O fuso da cobrança é o da
-- empresa (CompanyInfo.timezone), o mesmo de faturamento-horas/collect.ts.
--
-- Cada consulta é independente e termina com ponto e vírgula no fim da linha.
-- Não use ponto e vírgula dentro de comentários.
-- ============================================================================

BEGIN TRANSACTION READ ONLY;

-- Q01 — Fusos em uso. A cobrança corta o mês no fuso da EMPRESA e a Jornada no
-- fuso de CADA colaborador (WorkSchedule). Se todos forem iguais, o fuso não
-- explica nenhuma diferença do F4 (decisão D6).
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
)
SELECT 'empresa (cobrança)' AS origem,
       COALESCE(c.timezone, 'America/Sao_Paulo (padrão, sem cadastro)') AS fuso,
       1::bigint AS registros
FROM alvo
LEFT JOIN "CompanyInfo" c ON c."tenantId" = alvo.tenant_id
UNION ALL
SELECT 'jornada de colaborador', w.timezone, count(*)
FROM "WorkSchedule" w
JOIN alvo ON w.space = alvo.espaco
GROUP BY w.timezone
ORDER BY 1, 2;

-- Q02 — F2: sessões do chamado. "dia_na_previa" é o que a prévia do
-- fechamento mostra hoje (data UTC). "dia_local" é o dia real no fuso da
-- empresa, o que a cobrança usa para escolher o mês. Se "fechamento_de/ate"
-- contém "dia_local", o valor está no mês certo e o erro é só de exibição.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco,
         'MF-0008'::text AS chamado
),
fuso AS (
  SELECT COALESCE((SELECT c.timezone FROM "CompanyInfo" c
                   JOIN alvo ON c."tenantId" = alvo.tenant_id),
                  'America/Sao_Paulo') AS tz
)
SELECT k.code AS chamado,
       e.id AS entrada_id,
       e.executor,
       e.origin,
       fuso.tz AS fuso,
       e."startedAt" AS inicio_utc,
       (e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz AS inicio_local,
       to_char(e."startedAt", 'YYYY-MM-DD') AS dia_na_previa,
       to_char((e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz, 'YYYY-MM-DD') AS dia_local,
       round(e.seconds / 3600.0, 2) AS horas,
       (e."regularSeconds" IS NOT NULL AND e."overtimeSeconds" IS NOT NULL) AS classificada,
       l."billingRunId" AS fechamento_id,
       r.status AS fechamento_status,
       r."periodStartDate" AS fechamento_de,
       r."periodEndDate" AS fechamento_ate,
       l.billable AS linha_cobravel,
       l."amountCents" AS linha_valor_centavos,
       (l."releasedAt" IS NOT NULL) AS linha_liberada
FROM alvo
CROSS JOIN fuso
JOIN "Ticket" k
  ON k."tenantId" = alvo.tenant_id AND k.space = alvo.espaco
 AND (k.code = alvo.chamado OR k.protocol = alvo.chamado)
JOIN "Task" t ON t."ticketId" = k.id
JOIN "TaskTimeEntry" e ON e."taskId" = t.id
LEFT JOIN "BillingLine" l
  ON l."tenantId" = e."tenantId" AND l."sourceType" = 'TICKET_TIME' AND l."sourceId" = e.id
LEFT JOIN "BillingRun" r ON r.id = l."billingRunId"
ORDER BY e."startedAt", l."createdAt";

-- Q03 — F2 em todos os fechamentos: linhas de hora cujo dia local (no fuso
-- gravado no próprio fechamento) cai FORA do período dele. Esperado: nenhuma
-- linha. Se aparecer fechamento FINALIZED ou INVOICED aqui, ele vai para
-- revisão manual, nunca para correção automática.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
)
SELECT r.id AS fechamento_id,
       r.status,
       r."periodStartDate" AS de,
       r."periodEndDate" AS ate,
       r.timezone,
       count(*) AS linhas_fora_do_periodo,
       COALESCE(sum(l."amountCents") FILTER (WHERE l.billable), 0) AS valor_centavos
FROM "BillingLine" l
JOIN "BillingRun" r ON r.id = l."billingRunId"
JOIN alvo ON l."tenantId" = alvo.tenant_id AND l.space = alvo.espaco
WHERE l."sourceType" IN ('PROJECT_TIME', 'TICKET_TIME')
  AND to_char((l."sourceOccurredAt" AT TIME ZONE 'UTC') AT TIME ZONE r.timezone, 'YYYY-MM-DD')
      NOT BETWEEN r."periodStartDate" AND r."periodEndDate"
GROUP BY r.id
ORDER BY r."periodStartDate";

-- Q04 — F2 na tela: por mês local, quantas sessões a prévia mostra com o dia
-- errado (data UTC) e quantas ela mostra no mês errado (virada do mês).
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco,
         DATE '2026-09-01' AS de, DATE '2026-11-01' AS ate
),
fuso AS (
  SELECT COALESCE((SELECT c.timezone FROM "CompanyInfo" c
                   JOIN alvo ON c."tenantId" = alvo.tenant_id),
                  'America/Sao_Paulo') AS tz
)
SELECT to_char(x.loc, 'YYYY-MM') AS mes_local,
       count(*) AS sessoes_humanas,
       count(*) FILTER (WHERE to_char(e."startedAt", 'YYYY-MM-DD') <> to_char(x.loc, 'YYYY-MM-DD')) AS dia_errado_na_previa,
       count(*) FILTER (WHERE to_char(e."startedAt", 'YYYY-MM') <> to_char(x.loc, 'YYYY-MM')) AS mes_errado_na_previa
FROM "TaskTimeEntry" e
CROSS JOIN alvo
CROSS JOIN fuso
CROSS JOIN LATERAL (
  SELECT (e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz AS loc
) x
WHERE e."tenantId" = alvo.tenant_id AND e.space = alvo.espaco
  AND e.executor = 'HUMAN'
  AND x.loc >= alvo.de AND x.loc < alvo.ate
GROUP BY 1
ORDER BY 1;

-- Q05 — F4, F5 e F6: para onde foi cada hora cronometrada, por mês (fuso da
-- empresa). Os destinos espelham a ordem de faturamento-horas/pricing.ts
-- (priceTimeEntry) e collect.ts. "projeto: cobrável" ainda depende de haver
-- valor/hora resolvido (hierarquia Tarefa, Contrato, Cliente, Usuário, Espaço),
-- que esta consulta não recalcula. A linha "= total do mês" soma todos os
-- executores, como a Jornada.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco,
         DATE '2026-09-01' AS de, DATE '2026-11-01' AS ate
),
fuso AS (
  SELECT COALESCE((SELECT c.timezone FROM "CompanyInfo" c
                   JOIN alvo ON c."tenantId" = alvo.tenant_id),
                  'America/Sao_Paulo') AS tz
),
base AS (
  SELECT to_char(x.loc, 'YYYY-MM') AS mes,
         e.seconds,
         CASE
           WHEN e.executor <> 'HUMAN' THEN 'não humano: ' || e.executor::text
           WHEN t."ticketId" IS NOT NULL THEN
             CASE
               WHEN k.id IS NULL THEN 'chamado: fora, chamado inexistente no espaço'
               WHEN NOT x.classificada THEN 'chamado: fora, hora sem classificação normal/extra'
               WHEN k."clientId" IS NULL THEN 'chamado: fora, chamado sem cliente'
               WHEN k."billingKind" = 'PENDING' THEN 'chamado: fora, sem decisão de faturamento'
               WHEN k."billingKind" <> 'BILLABLE' THEN 'chamado: sem receita, ' || k."billingKind"::text
               WHEN COALESCE(k."hourlyRateCentsSnapshot", 0) <= 0 THEN 'chamado: fora, sem valor/hora'
               ELSE 'chamado: cobrável'
             END
           WHEN t."projectPlanId" IS NOT NULL THEN
             CASE
               WHEN p.id IS NULL THEN 'projeto: fora, projeto excluído ou de outro espaço'
               WHEN p."billingModel" IS NULL THEN 'projeto: fora, sem modalidade'
               WHEN p."billingModel" = 'FIXED_PRICE' THEN 'projeto: fora, preço fechado'
               WHEN p."billingModel" = 'HYBRID' AND t."additionalBillingAuthorizedAt" IS NULL
                 THEN 'projeto: fora, híbrido sem autorização da tarefa'
               WHEN NOT x.classificada THEN 'projeto: fora, hora sem classificação normal/extra'
               WHEN p."clientId" IS NULL THEN 'projeto: fora, projeto sem cliente'
               ELSE 'projeto: cobrável se houver valor/hora, ' || p."billingModel"::text
             END
           WHEN t."contractId" IS NOT NULL THEN 'sem vínculo: tarefa de contrato'
           WHEN t."dealId" IS NOT NULL OR t."proposalId" IS NOT NULL THEN 'sem vínculo: tarefa comercial'
           ELSE 'sem vínculo: nenhum'
         END AS destino
  FROM "TaskTimeEntry" e
  CROSS JOIN alvo
  CROSS JOIN fuso
  CROSS JOIN LATERAL (
    SELECT (e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz AS loc,
           (e."regularSeconds" IS NOT NULL AND e."overtimeSeconds" IS NOT NULL) AS classificada
  ) x
  JOIN "Task" t ON t.id = e."taskId"
  LEFT JOIN "Ticket" k
    ON k.id = t."ticketId" AND k."tenantId" = alvo.tenant_id AND k.space = alvo.espaco
  LEFT JOIN "ProjectPlan" p
    ON p.id = t."projectPlanId" AND p."tenantId" = alvo.tenant_id AND p.space = alvo.espaco
   AND p."deletedAt" IS NULL
  WHERE e."tenantId" = alvo.tenant_id AND e.space = alvo.espaco
    AND x.loc >= alvo.de AND x.loc < alvo.ate
)
SELECT COALESCE(mes, 'TOTAL') AS mes,
       COALESCE(destino, '= total do mês') AS destino,
       count(*) AS sessoes,
       sum(seconds) AS segundos,
       (sum(seconds) / 3600)::text || 'h' || lpad(((sum(seconds) % 3600) / 60)::text, 2, '0') AS horas
FROM base
GROUP BY ROLLUP (base.mes, base.destino)
ORDER BY GROUPING(base.mes), base.mes, GROUPING(base.destino), base.destino;

-- Q06 — F4 e F7: horas HUMANAS por colaborador e mês. "jornada" corta o mês no
-- fuso da pessoa (o que a tela da Jornada soma). "fuso_empresa" corta no fuso
-- da empresa. "vinculada" é a parte em tarefa com chamado ou projeto, a única
-- que a cobrança chega a ler. Também é a referência para a API do FINN (F7).
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco,
         DATE '2026-09-01' AS de, DATE '2026-11-01' AS ate
),
fuso AS (
  SELECT COALESCE((SELECT c.timezone FROM "CompanyInfo" c
                   JOIN alvo ON c."tenantId" = alvo.tenant_id),
                  'America/Sao_Paulo') AS tz
),
meses AS (
  SELECT to_char(m, 'YYYY-MM') AS mes
  FROM alvo, generate_series(alvo.de::timestamp, (alvo.ate - 1)::timestamp, interval '1 month') AS m
),
base AS (
  SELECT e."performedById",
         e.seconds,
         to_char((e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz, 'YYYY-MM') AS mes_empresa,
         to_char((e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(w.timezone, 'America/Sao_Paulo'), 'YYYY-MM') AS mes_pessoa,
         (t."ticketId" IS NOT NULL OR t."projectPlanId" IS NOT NULL) AS vinculada
  FROM "TaskTimeEntry" e
  CROSS JOIN alvo
  CROSS JOIN fuso
  JOIN "Task" t ON t.id = e."taskId"
  LEFT JOIN "WorkSchedule" w ON w."userId" = e."performedById" AND w.space = alvo.espaco
  WHERE e."tenantId" = alvo.tenant_id AND e.space = alvo.espaco
    AND e.executor = 'HUMAN'
    AND e."startedAt" >= alvo.de - 2 AND e."startedAt" < alvo.ate + 2
),
soma AS (
  SELECT m.mes,
         b."performedById",
         COALESCE(sum(b.seconds) FILTER (WHERE b.mes_pessoa = m.mes), 0) AS jornada,
         COALESCE(sum(b.seconds) FILTER (WHERE b.mes_empresa = m.mes), 0) AS fuso_empresa,
         COALESCE(sum(b.seconds) FILTER (WHERE b.mes_empresa = m.mes AND b.vinculada), 0) AS vinculada
  FROM meses m
  CROSS JOIN base b
  GROUP BY m.mes, b."performedById"
)
SELECT s.mes,
       s."performedById" AS usuario_id,
       COALESCE(u.name, '(sem executor gravado)') AS usuario,
       (s.jornada / 3600)::text || 'h' || lpad(((s.jornada % 3600) / 60)::text, 2, '0') AS horas_jornada,
       (s.fuso_empresa / 3600)::text || 'h' || lpad(((s.fuso_empresa % 3600) / 60)::text, 2, '0') AS horas_fuso_empresa,
       (s.vinculada / 3600)::text || 'h' || lpad(((s.vinculada % 3600) / 60)::text, 2, '0') AS horas_vinculadas,
       s.jornada AS seg_jornada,
       s.fuso_empresa AS seg_fuso_empresa,
       s.vinculada AS seg_vinculada
FROM soma s
LEFT JOIN "User" u ON u.id = s."performedById"
WHERE s.jornada > 0 OR s.fuso_empresa > 0
ORDER BY s.mes, usuario;

-- Q07 — F5: tempo não humano por mês e executor, e quanto dele se sobrepõe a
-- uma sessão humana. A sobreposição é aproximada: soma o encontro com cada
-- sessão humana e limita à duração da sessão, então duas pessoas na mesma
-- janela não contam em dobro, mas também não são descontadas uma da outra.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco,
         DATE '2026-09-01' AS de, DATE '2026-11-01' AS ate
),
fuso AS (
  SELECT COALESCE((SELECT c.timezone FROM "CompanyInfo" c
                   JOIN alvo ON c."tenantId" = alvo.tenant_id),
                  'America/Sao_Paulo') AS tz
),
nh AS (
  SELECT e.id, e.executor, e."taskId", e."startedAt", e."endedAt", e.seconds,
         to_char((e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz, 'YYYY-MM') AS mes,
         (t."ticketId" IS NOT NULL OR t."projectPlanId" IS NOT NULL) AS vinculada
  FROM "TaskTimeEntry" e
  CROSS JOIN alvo
  CROSS JOIN fuso
  JOIN "Task" t ON t.id = e."taskId"
  WHERE e."tenantId" = alvo.tenant_id AND e.space = alvo.espaco
    AND e.executor <> 'HUMAN'
    AND (e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz >= alvo.de
    AND (e."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE fuso.tz < alvo.ate
)
SELECT nh.mes,
       nh.executor,
       count(*) AS sessoes,
       sum(nh.seconds) AS seg_total,
       COALESCE(sum(nh.seconds) FILTER (WHERE nh.vinculada), 0) AS seg_em_tarefa_vinculada,
       sum(mt.s) AS seg_sobreposto_humano_mesma_tarefa,
       sum(qt.s) AS seg_sobreposto_humano_qualquer_tarefa,
       COALESCE(sum(nh.seconds - mt.s) FILTER (WHERE nh.vinculada), 0) AS seg_vinculado_sem_sobreposicao
FROM nh
CROSS JOIN LATERAL (
  SELECT LEAST(nh.seconds, COALESCE(sum(GREATEST(0, EXTRACT(EPOCH FROM
           LEAST(nh."endedAt", h."endedAt") - GREATEST(nh."startedAt", h."startedAt")))), 0))::bigint AS s
  FROM "TaskTimeEntry" h
  WHERE h."taskId" = nh."taskId" AND h.executor = 'HUMAN'
    AND h."startedAt" < nh."endedAt" AND h."endedAt" > nh."startedAt"
) mt
CROSS JOIN LATERAL (
  SELECT LEAST(nh.seconds, COALESCE(sum(GREATEST(0, EXTRACT(EPOCH FROM
           LEAST(nh."endedAt", h."endedAt") - GREATEST(nh."startedAt", h."startedAt")))), 0))::bigint AS s
  FROM "TaskTimeEntry" h
  JOIN alvo ON h."tenantId" = alvo.tenant_id AND h.space = alvo.espaco
  WHERE h.executor = 'HUMAN'
    AND h."startedAt" < nh."endedAt" AND h."endedAt" > nh."startedAt"
) qt
GROUP BY nh.mes, nh.executor
ORDER BY 1, 2;

-- Q08 — F3: chamados com valor estimado ou faturáveis. "api_valor_centavos" é
-- o campo billableAmountCents que a API de chamados devolve (estimado, só se
-- BILLABLE). Nenhuma tela o mostra como "cobrável": quem o lê é a API. Compare
-- com o registrado e com o que já entrou em fechamento ativo.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
),
h AS (
  SELECT t."ticketId", sum(e.seconds) AS seg
  FROM "TaskTimeEntry" e
  JOIN "Task" t ON t.id = e."taskId"
  JOIN alvo ON e."tenantId" = alvo.tenant_id AND e.space = alvo.espaco
  WHERE e.executor = 'HUMAN' AND t."ticketId" IS NOT NULL
  GROUP BY t."ticketId"
),
f AS (
  SELECT l."ticketId",
         sum(l."workedSeconds") AS seg,
         COALESCE(sum(l."amountCents") FILTER (WHERE l.billable), 0) AS valor
  FROM "BillingLine" l
  JOIN "BillingRun" r ON r.id = l."billingRunId"
  JOIN alvo ON l."tenantId" = alvo.tenant_id AND l.space = alvo.espaco
  WHERE l."sourceType" = 'TICKET_TIME' AND l."releasedAt" IS NULL AND r.status <> 'CANCELLED'
  GROUP BY l."ticketId"
)
SELECT k.code AS chamado,
       k.protocol,
       k.status,
       k."triageState",
       k."billingKind",
       (k."clientId" IS NOT NULL) AS tem_cliente,
       k."estimatedMinutes" AS estimado_min,
       k."hourlyRateCentsSnapshot" AS valor_hora_centavos,
       k."estimatedAmountCents" AS estimado_centavos,
       CASE WHEN k."billingKind" = 'BILLABLE' THEN k."estimatedAmountCents" END AS api_valor_centavos,
       COALESCE(h.seg, 0) AS seg_registrado,
       round(COALESCE(h.seg, 0) * k."hourlyRateCentsSnapshot" / 3600.0) AS registrado_x_valor_hora_centavos,
       COALESCE(f.seg, 0) AS seg_em_fechamento,
       COALESCE(f.valor, 0) AS valor_em_fechamento_centavos
FROM "Ticket" k
JOIN alvo ON k."tenantId" = alvo.tenant_id AND k.space = alvo.espaco
LEFT JOIN h ON h."ticketId" = k.id
LEFT JOIN f ON f."ticketId" = k.id
WHERE k."deletedAt" IS NULL
  AND (k."billingKind" = 'BILLABLE' OR k."estimatedAmountCents" IS NOT NULL)
ORDER BY k.number;

-- Q09 — F8: tarefas por status. O Quadro do MyFamily só tem colunas para
-- TODO, IN_PROGRESS, REVIEW e DONE (spaces/config.ts) e ignora os outros. O
-- Dashboard conta como ativa tudo que não é DONE nem CANCELLED (kpis.ts).
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
)
SELECT t.status,
       count(*) AS tarefas,
       (t.status::text IN ('TODO', 'IN_PROGRESS', 'REVIEW', 'DONE')) AS tem_coluna_no_quadro,
       CASE
         WHEN t.status = 'DONE' THEN 'concluída'
         WHEN t.status = 'CANCELLED' THEN 'fora (cancelada)'
         ELSE 'ativa'
       END AS dashboard_conta_como
FROM "Task" t
JOIN alvo ON t."tenantId" = alvo.tenant_id AND t.space = alvo.espaco
WHERE t."deletedAt" IS NULL
GROUP BY t.status
ORDER BY t.status;

-- Q10 — F8 em uma linha: os números das duas telas pela fórmula de cada uma.
-- Se "ativas_fora_do_quadro" for 0 e as duas telas divergirem, a diferença é
-- de momento (uma tarefa mudou de status entre as duas leituras), veja Q11.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
),
s AS (
  SELECT t.status::text AS status, count(*) AS n
  FROM "Task" t
  JOIN alvo ON t."tenantId" = alvo.tenant_id AND t.space = alvo.espaco
  WHERE t."deletedAt" IS NULL
  GROUP BY t.status
)
SELECT COALESCE(sum(n), 0) AS total,
       COALESCE(sum(n) FILTER (WHERE status NOT IN ('DONE', 'CANCELLED')), 0) AS dashboard_ativas,
       COALESCE(sum(n) FILTER (WHERE status = 'DONE'), 0) AS dashboard_concluidas,
       COALESCE(sum(n) FILTER (WHERE status IN ('TODO', 'IN_PROGRESS', 'REVIEW')), 0) AS quadro_ativas,
       COALESCE(sum(n) FILTER (WHERE status = 'DONE'), 0) AS quadro_concluidas,
       COALESCE(sum(n) FILTER (WHERE status NOT IN ('TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'CANCELLED')), 0) AS ativas_fora_do_quadro,
       COALESCE(sum(n) FILTER (WHERE status = 'CANCELLED'), 0) AS canceladas
FROM s;

-- Q11 — F8: tarefas concluídas, canceladas ou alteradas nos últimos 7 dias,
-- para conferir se uma delas mudou entre a leitura do Dashboard e a do Quadro.
WITH alvo AS (
  SELECT 'leadforge'::text AS tenant_id, 'myfamily'::text AS espaco
)
SELECT t.id AS tarefa_id,
       t.status,
       t."completedAt",
       t."cancelledAt",
       t."updatedAt"
FROM "Task" t
JOIN alvo ON t."tenantId" = alvo.tenant_id AND t.space = alvo.espaco
WHERE t."deletedAt" IS NULL
  AND GREATEST(t."completedAt", t."cancelledAt", t."updatedAt") >= (now() AT TIME ZONE 'UTC') - interval '7 days'
ORDER BY GREATEST(t."completedAt", t."cancelledAt", t."updatedAt") DESC;

ROLLBACK;
