-- ============================================================================
-- Auditoria técnica (2026-10-22) — recorrência duplicada — SOMENTE LEITURA
--
-- Como rodar (quem opera o banco, no banco que quiser inventariar):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f scripts/sql/auditoria-recorrencia-duplicada.sql
--
-- Garantias:
--   * A transação é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, estados, datas e contagens. Nenhum nome, e-mail,
--     telefone, descrição de lançamento nem conteúdo de imagem.
--   * Nada aqui limpa, corrige ou apaga dado. Decidir o que fazer com o
--     resultado é do dono.
-- ============================================================================
BEGIN READ ONLY;

-- Q01 — FIX.1: competências duplicadas em séries recorrentes genéricas.
-- Uma linha por (tenant, espaço, série, vencimento) com mais de um lançamento
-- não excluído. O "Adiar" corrigido NUNCA cria duplicata nova, mas pode haver
-- legado do bug antigo (cron recriando meses já existentes). Atenção: um
-- "Adiar" legítimo também deixa DUAS linhas no mesmo vencimento (a adiada e a
-- sucessora que já existia) — compare `ids_ordem_criacao` e `pagas` antes de
-- concluir que é duplicata. Séries do ciclo de vida (4C) vêm sinalizadas.
SELECT i."tenantId",
       i."space",
       i."recurringGroupId",
       i."dueDate"::date AS vencimento,
       count(*) AS qtd,
       count(*) FILTER (WHERE i."status" = 'PAID') AS pagas,
       count(*) FILTER (WHERE i."status" = 'CANCELLED') AS canceladas,
       bool_or(i."recurrenceManagedBy" IS NOT NULL) AS serie_ciclo_vida,
       array_agg(i."id" ORDER BY i."createdAt") AS ids_ordem_criacao,
       min(i."createdAt") AS primeira_criacao,
       max(i."createdAt") AS ultima_criacao
  FROM "Invoice" i
 WHERE i."deletedAt" IS NULL
   AND i."recurring" = true
   AND i."recurringGroupId" IS NOT NULL
 GROUP BY i."tenantId", i."space", i."recurringGroupId", i."dueDate"::date
HAVING count(*) > 1
 ORDER BY i."tenantId", i."space", i."recurringGroupId", vencimento;

-- Q02 — FIX.1: quanto a duplicação pode ter pesado no custo operacional
-- (despesa recorrente sem cliente, a que alimenta a Precifica), por espaço e ano.
SELECT d."tenantId",
       d."space",
       extract(year FROM d."vencimento")::int AS ano,
       count(*) AS grupos_com_duplicata,
       sum(d."excedente") AS lancamentos_a_mais,
       sum(d."valor_excedente") AS valor_a_mais
  FROM (
    SELECT i."tenantId", i."space", i."recurringGroupId", i."dueDate"::date AS vencimento,
           count(*) - 1 AS excedente,
           (count(*) - 1) * max(i."amount") AS valor_excedente
      FROM "Invoice" i
     WHERE i."deletedAt" IS NULL
       AND i."recurring" = true
       AND i."type" = 'PAYABLE'
       AND i."clientId" IS NULL
       AND i."recurringGroupId" IS NOT NULL
       AND i."status" <> 'CANCELLED'
     GROUP BY i."tenantId", i."space", i."recurringGroupId", i."dueDate"::date
    HAVING count(*) > 1
  ) d
 GROUP BY d."tenantId", d."space", ano
 ORDER BY d."tenantId", d."space", ano;

ROLLBACK;
