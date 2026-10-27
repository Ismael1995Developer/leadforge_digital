-- ============================================================================
-- Metas e Projeções — GOALS.0 — cobertura das fontes oficiais — SOMENTE LEITURA
--
-- Mede se os dados que as metas vão ler (docs/metas.md) estão completos.
-- Não roda em produção por conta própria: quem opera o banco decide onde
-- rodar, no banco que quiser inventariar:
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/metas-goals0-cobertura.sql
--
-- Garantias:
--   * A transação é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, tenant, espaço, estados, meses e contagens. Nenhum
--     nome, e-mail, telefone, documento, descrição, valor nem texto livre.
--   * Nada aqui corrige, apaga ou preenche dado. O que fazer com o resultado
--     é decisão do dono.
--   * Recorte de mês no fuso da operação (America/Sao_Paulo, o de
--     CompanyInfo.timezone — conferir em Q18). As colunas de instante são
--     timestamp sem fuso gravado em UTC.
-- ============================================================================
BEGIN READ ONLY;

-- Q01 — RECEITA_RECEBIDA: fatura PAGA sem data do pagamento (paidAt nulo).
-- Recebível sem paidAt não tem dia de recebimento: fica fora da meta.
SELECT i."tenantId", i."space", i."type",
       count(*) AS "pagas",
       count(*) FILTER (WHERE i."paidAt" IS NULL) AS "pagasSemPaidAt"
  FROM "Invoice" i
 WHERE i."status" = 'PAID' AND i."deletedAt" IS NULL
 GROUP BY i."tenantId", i."space", i."type"
 ORDER BY i."tenantId", i."space", i."type";

-- Q02 — RECEITA_RECEBIDA: recebimento PARCIAL (PENDING com paidAmount) — sem
-- data por parcela até o release 2 (InvoiceReceipt). Mede o tamanho do buraco.
SELECT i."tenantId", i."space",
       count(*) AS "parciais",
       count(*) FILTER (WHERE i."paidAt" IS NULL) AS "parciaisSemPaidAt"
  FROM "Invoice" i
 WHERE i."type" = 'RECEIVABLE' AND i."status" = 'PENDING'
   AND i."paidAmount" IS NOT NULL AND i."paidAmount" > 0
   AND i."deletedAt" IS NULL
 GROUP BY i."tenantId", i."space"
 ORDER BY i."tenantId", i."space";

-- Q03 — D2 e MRR: recebíveis por lineType e recorrência. Mostra quanto é
-- repasse (MEDIA_BUDGET, THIRD_PARTY_COST) e quanta recorrente tem lineType nulo.
SELECT i."tenantId", i."space",
       COALESCE(i."lineType"::text, '(nulo)') AS "lineType",
       i."recurring",
       count(*) AS "total",
       count(*) FILTER (WHERE i."status" = 'PAID') AS "pagas",
       count(*) FILTER (WHERE i."status" = 'CANCELLED') AS "canceladas"
  FROM "Invoice" i
 WHERE i."type" = 'RECEIVABLE' AND i."deletedAt" IS NULL
 GROUP BY i."tenantId", i."space", COALESCE(i."lineType"::text, '(nulo)'), i."recurring"
 ORDER BY i."tenantId", i."space", 3, 4;

-- Q04 — NOVOS_CLIENTES (D4): recebível pago sem cliente não pode ser
-- atribuído a "primeiro recebimento do cliente".
SELECT i."tenantId", i."space",
       count(*) AS "pagasSemCliente"
  FROM "Invoice" i
 WHERE i."type" = 'RECEIVABLE' AND i."status" = 'PAID'
   AND i."clientId" IS NULL AND i."deletedAt" IS NULL
 GROUP BY i."tenantId", i."space"
 ORDER BY i."tenantId", i."space";

-- Q05 — NOVOS_CLIENTES (D4): clientes por mês do PRIMEIRO recebimento.
SELECT f."tenantId", f."space",
       to_char(f."primeiro" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS "mes",
       count(*) AS "novosClientes"
  FROM (SELECT i."tenantId", i."space", i."clientId", min(i."paidAt") AS "primeiro"
          FROM "Invoice" i
         WHERE i."type" = 'RECEIVABLE' AND i."status" = 'PAID'
           AND i."paidAt" IS NOT NULL AND i."clientId" IS NOT NULL
           AND i."deletedAt" IS NULL
         GROUP BY i."tenantId", i."space", i."clientId") f
 GROUP BY f."tenantId", f."space", 3
 ORDER BY f."tenantId", f."space", 3;

-- Q06 — Reuniões comerciais: cobertura de Meeting.dealId (e clientId).
SELECT m."tenantId", m."space", m."status",
       count(*) AS "reunioes",
       count(*) FILTER (WHERE m."dealId" IS NOT NULL) AS "comDeal",
       count(*) FILTER (WHERE m."clientId" IS NOT NULL) AS "comCliente"
  FROM "Meeting" m
 WHERE m."deletedAt" IS NULL
 GROUP BY m."tenantId", m."space", m."status"
 ORDER BY m."tenantId", m."space", m."status";

-- Q07 — SalesGoal existentes (D9): meta do time × por vendedor, períodos.
SELECT g."tenantId", g."space",
       count(*) FILTER (WHERE g."assigneeId" IS NULL) AS "metasDoTime",
       count(*) FILTER (WHERE g."assigneeId" IS NOT NULL) AS "metasPorVendedor",
       min(g."period") AS "primeiroPeriodo",
       max(g."period") AS "ultimoPeriodo"
  FROM "SalesGoal" g
 GROUP BY g."tenantId", g."space"
 ORDER BY g."tenantId", g."space";

-- Q08 — SalesGoal do time DUPLICADA no mesmo período (o índice único não
-- barra assigneeId nulo). Precisa estar vazio antes de migrar no GOALS.11.
SELECT g."tenantId", g."space", g."period",
       count(*) AS "total", array_agg(g."id" ORDER BY g."createdAt") AS "ids"
  FROM "SalesGoal" g
 WHERE g."assigneeId" IS NULL
 GROUP BY g."tenantId", g."space", g."period"
HAVING count(*) > 1
 ORDER BY g."tenantId", g."space", g."period";

-- Q09 — VENDAS (D3): negócio ganho sem wonAt, self-service sem preço
-- numérico congelado, e ganho sem proposta aceita nem compra self-service.
SELECT d."tenantId", d."space",
       count(*) AS "ganhos",
       count(*) FILTER (WHERE d."wonAt" IS NULL) AS "semWonAt",
       count(*) FILTER (WHERE (d."metadata" -> 'purchase') IS NOT NULL) AS "selfService",
       count(*) FILTER (WHERE (d."metadata" -> 'purchase') IS NOT NULL
                          AND jsonb_typeof(d."metadata" -> 'purchase' -> 'price') IS DISTINCT FROM 'number') AS "selfServiceSemPrecoNumerico",
       count(*) FILTER (WHERE (d."metadata" -> 'purchase') IS NULL
                          AND NOT EXISTS (SELECT 1 FROM "Proposal" p
                                           WHERE p."dealId" = d."id" AND p."deletedAt" IS NULL
                                             AND p."acceptedAt" IS NOT NULL)) AS "semPropostaAceitaNemCompra"
  FROM "Deal" d
 WHERE d."stage" = 'WON' AND d."deletedAt" IS NULL
 GROUP BY d."tenantId", d."space"
 ORDER BY d."tenantId", d."space";

-- Q10 — VENDAS (D3): os negócios ganhos sem proposta aceita nem compra
-- self-service, um a um (só id e data), para conferência manual.
SELECT d."tenantId", d."space", d."id", d."wonAt"
  FROM "Deal" d
 WHERE d."stage" = 'WON' AND d."deletedAt" IS NULL
   AND (d."metadata" -> 'purchase') IS NULL
   AND NOT EXISTS (SELECT 1 FROM "Proposal" p
                    WHERE p."dealId" = d."id" AND p."deletedAt" IS NULL
                      AND p."acceptedAt" IS NOT NULL)
 ORDER BY d."tenantId", d."space", d."wonAt" NULLS FIRST
 LIMIT 500;

-- Q11 — Proposta aceita sem Deal, sem acceptedVersion, com a versão aceita
-- ausente, ou com status de aceita mas sem acceptedAt.
SELECT p."tenantId", p."space",
       count(*) AS "aceitas",
       count(*) FILTER (WHERE p."dealId" IS NULL) AS "semDeal",
       count(*) FILTER (WHERE p."acceptedVersion" IS NULL) AS "semAcceptedVersion",
       count(*) FILTER (WHERE p."acceptedVersion" IS NOT NULL
                          AND NOT EXISTS (SELECT 1 FROM "ProposalVersion" v
                                           WHERE v."proposalId" = p."id"
                                             AND v."version" = p."acceptedVersion")) AS "versaoAceitaAusente",
       count(*) FILTER (WHERE p."acceptedAt" IS NULL) AS "aceitaSemAcceptedAt"
  FROM "Proposal" p
 WHERE p."deletedAt" IS NULL
   AND (p."acceptedAt" IS NOT NULL OR p."status" IN ('ACCEPTED', 'COMPLETED'))
 GROUP BY p."tenantId", p."space"
 ORDER BY p."tenantId", p."space";

-- Q12 — Valor da venda (D3): a versão aceita tem total numérico? Quantas
-- vezes Deal.estimatedValue diverge dele (por que ele não é autoridade).
-- Uma linha por proposta aceita de negócio ganho.
SELECT d."tenantId", d."space",
       count(*) AS "propostasAceitasDeGanhos",
       count(*) FILTER (WHERE v."id" IS NULL) AS "semVersaoAceita",
       count(*) FILTER (WHERE v."id" IS NOT NULL
                          AND jsonb_typeof(v."snapshot" -> 'total') IS DISTINCT FROM 'number') AS "totalNaoNumerico",
       count(*) FILTER (WHERE jsonb_typeof(v."snapshot" -> 'total') = 'number'
                          AND d."estimatedValue" IS DISTINCT FROM
                              CASE WHEN jsonb_typeof(v."snapshot" -> 'total') = 'number'
                                   THEN (v."snapshot" ->> 'total')::numeric END) AS "estimatedValueDiverge"
  FROM "Deal" d
  JOIN "Proposal" p ON p."dealId" = d."id" AND p."deletedAt" IS NULL
                   AND p."acceptedAt" IS NOT NULL
  LEFT JOIN "ProposalVersion" v ON v."proposalId" = p."id"
                               AND v."version" = p."acceptedVersion"
 WHERE d."stage" = 'WON' AND d."deletedAt" IS NULL
 GROUP BY d."tenantId", d."space"
 ORDER BY d."tenantId", d."space";

-- Q13 — PROPOSTAS_ENVIADAS: proposta que saiu do rascunho sem nenhum evento
-- proposal.sent (legado) — não aparece na contagem pelo 1º envio.
SELECT p."tenantId", p."space", p."status",
       count(*) AS "total",
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CommercialFlowEvent" e
                                           WHERE e."proposalId" = p."id"
                                             AND e."type" = 'proposal.sent')) AS "semEventoDeEnvio"
  FROM "Proposal" p
 WHERE p."deletedAt" IS NULL AND p."status" <> 'DRAFT'
 GROUP BY p."tenantId", p."space", p."status"
 ORDER BY p."tenantId", p."space", p."status";

-- Q14 — Funil: volume mensal dos últimos 12 meses por etapa (lead, proposta
-- enviada pelo 1º envio, proposta aceita, venda). Decide a janela 90/180 dias
-- e se a amostra mínima (20/5) é alcançável.
SELECT x."tenantId", x."space", x."etapa", x."mes", count(*) AS "total"
  FROM (SELECT d."tenantId", d."space", 'lead' AS "etapa",
               to_char(d."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS "mes"
          FROM "Deal" d
         WHERE d."deletedAt" IS NULL
           AND d."createdAt" >= (now() AT TIME ZONE 'UTC') - interval '12 months'
        UNION ALL
        SELECT e."tenantId", e."space", 'proposta_enviada' AS "etapa",
               to_char(min(e."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS "mes"
          FROM "CommercialFlowEvent" e
          JOIN "Proposal" p ON p."id" = e."proposalId" AND p."deletedAt" IS NULL
         WHERE e."type" = 'proposal.sent'
         GROUP BY e."tenantId", e."space", e."proposalId"
        HAVING min(e."createdAt") >= (now() AT TIME ZONE 'UTC') - interval '12 months'
        UNION ALL
        SELECT p."tenantId", p."space", 'proposta_aceita' AS "etapa",
               to_char(p."acceptedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS "mes"
          FROM "Proposal" p
         WHERE p."deletedAt" IS NULL
           AND p."acceptedAt" >= (now() AT TIME ZONE 'UTC') - interval '12 months'
        UNION ALL
        SELECT d."tenantId", d."space", 'venda' AS "etapa",
               to_char(d."wonAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS "mes"
          FROM "Deal" d
         WHERE d."stage" = 'WON' AND d."deletedAt" IS NULL
           AND d."wonAt" >= (now() AT TIME ZONE 'UTC') - interval '12 months') x
 GROUP BY x."tenantId", x."space", x."etapa", x."mes"
 ORDER BY x."tenantId", x."space", x."etapa", x."mes";

-- Q15 — HORAS_FATURAVEIS: sessões dos últimos 12 meses sem classificação
-- normal/extra (saem da cobrança) e de IA sem origem TIMER (não faturáveis).
SELECT t."tenantId", t."space", t."executor",
       count(*) AS "sessoes",
       count(*) FILTER (WHERE t."regularSeconds" IS NULL AND t."overtimeSeconds" IS NULL) AS "semClassificacao",
       count(*) FILTER (WHERE t."executor" = 'AI' AND t."origin" IS DISTINCT FROM 'TIMER') AS "iaSemOrigemTimer"
  FROM "TaskTimeEntry" t
 WHERE t."startedAt" >= (now() AT TIME ZONE 'UTC') - interval '12 months'
 GROUP BY t."tenantId", t."space", t."executor"
 ORDER BY t."tenantId", t."space", t."executor";

-- Q16 — HORAS_FATURAVEIS: chamados que tiram hora da cobrança — encerrado sem
-- closedAt, faturável ainda aberto (aguardando encerramento = PROJETADO) e
-- sem decisão de faturamento.
SELECT k."tenantId", k."space",
       count(*) FILTER (WHERE k."status" = 'CLOSED' AND k."closedAt" IS NULL) AS "encerradoSemClosedAt",
       count(*) FILTER (WHERE k."billingKind" = 'BILLABLE' AND k."status" <> 'CLOSED'
                          AND k."status" <> 'CANCELLED') AS "faturavelAberto",
       count(*) FILTER (WHERE k."billingKind" = 'PENDING' AND k."status" <> 'CLOSED'
                          AND k."status" <> 'CANCELLED') AS "semDecisaoDeFaturamento"
  FROM "Ticket" k
 WHERE k."deletedAt" IS NULL
 GROUP BY k."tenantId", k."space"
 ORDER BY k."tenantId", k."space";

-- Q17 — HORAS_FATURAVEIS: projeto sem modalidade de cobrança (BILLING_MODEL_UNSET
-- tira a hora de projeto da cobrança), por espaço e status.
SELECT pp."tenantId", pp."space", pp."status",
       count(*) AS "projetos",
       count(*) FILTER (WHERE pp."billingModel" IS NULL) AS "semModalidade"
  FROM "ProjectPlan" pp
 WHERE pp."deletedAt" IS NULL
 GROUP BY pp."tenantId", pp."space", pp."status"
 ORDER BY pp."tenantId", pp."space", pp."status";

-- Q18 — Dias úteis: fuso, dias da semana e exceções do calendário da empresa.
SELECT c."tenantId", c."timezone", c."businessDays",
       (SELECT count(*) FROM "CompanyCalendarException" x
         WHERE x."tenantId" = c."tenantId") AS "excecoes"
  FROM "CompanyInfo" c
 ORDER BY c."tenantId";

-- Q19 — RECEITA_RECEBIDA: a tabela de recebimentos por data (release 2) já
-- existe neste banco? Sem ela, parcial não tem data.
SELECT to_regclass('public."InvoiceReceipt"') IS NOT NULL AS "invoiceReceiptDisponivel";

ROLLBACK;
