-- ============================================================================
-- FIX.12 — pré-checagem das migrations de unicidade — SOMENTE LEITURA
--
-- Rode ANTES de aplicar 20261022100000_fix12_unique_initial_charge_and_services
-- e 20261022110000_fix12_setup_followup_unique_by_due_date
-- (quem opera o banco, no banco que quiser inventariar):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/fix12-duplicidades.sql
--
-- Garantias:
--   * A transação é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, estados, datas e contagens. Nenhum nome, e-mail,
--     descrição de lançamento nem valor.
--   * Nada aqui corrige ou apaga dado. Se alguma consulta devolver linhas, a
--     migration FALHA ao criar o índice: decidir o que fazer (soft delete de
--     qual duplicata) é do dono, antes de aplicar.
-- ============================================================================
BEGIN READ ONLY;

-- Q01 — ContractedService duplicado por contrato + serviço (ativos).
SELECT cs."tenantId", cs."space", cs."contractId", cs."serviceId",
       count(*) AS "total", array_agg(cs."id" ORDER BY cs."createdAt") AS "ids"
  FROM "ContractedService" cs
 WHERE cs."contractId" IS NOT NULL AND cs."deletedAt" IS NULL
 GROUP BY cs."tenantId", cs."space", cs."contractId", cs."serviceId"
HAVING count(*) > 1
 ORDER BY count(*) DESC;

-- Q02 — ContractedService duplicado por proposta + serviço (avulso, sem contrato).
SELECT cs."tenantId", cs."space", cs."proposalId", cs."serviceId",
       count(*) AS "total", array_agg(cs."id" ORDER BY cs."createdAt") AS "ids"
  FROM "ContractedService" cs
 WHERE cs."contractId" IS NULL AND cs."proposalId" IS NOT NULL
   AND cs."deletedAt" IS NULL
 GROUP BY cs."tenantId", cs."space", cs."proposalId", cs."serviceId"
HAVING count(*) > 1
 ORDER BY count(*) DESC;

-- Q03 — ContractedService duplicado por paymentReference (ativos).
SELECT cs."tenantId", cs."paymentReference",
       count(*) AS "total", array_agg(cs."id" ORDER BY cs."createdAt") AS "ids"
  FROM "ContractedService" cs
 WHERE cs."paymentReference" IS NOT NULL AND cs."deletedAt" IS NULL
 GROUP BY cs."tenantId", cs."paymentReference"
HAVING count(*) > 1
 ORDER BY count(*) DESC;

-- Q04 — Invoice inicial ativa duplicada por proposta.
SELECT i."tenantId", i."space", i."proposalId", i."lineType",
       count(*) AS "total", array_agg(i."id" ORDER BY i."createdAt") AS "ids"
  FROM "Invoice" i
 WHERE i."isInitialCharge" = true AND i."proposalId" IS NOT NULL
   AND i."recurring" = false AND i."deletedAt" IS NULL
   AND i."status" <> 'CANCELLED'
 GROUP BY i."tenantId", i."space", i."proposalId", i."lineType"
HAVING count(*) > 1
 ORDER BY count(*) DESC;

-- Q05 — Parcela/saldo de setup (não inicial, não recorrente) duplicada por
-- proposta e vencimento (índice Invoice_setup_followup_active_key).
SELECT i."tenantId", i."space", i."proposalId", i."dueDate",
       count(*) AS "total", array_agg(i."id" ORDER BY i."createdAt") AS "ids"
  FROM "Invoice" i
 WHERE i."lineType" = 'SETUP' AND i."isInitialCharge" = false
   AND i."proposalId" IS NOT NULL AND i."recurring" = false
   AND i."deletedAt" IS NULL AND i."status" <> 'CANCELLED'
 GROUP BY i."tenantId", i."space", i."proposalId", i."dueDate"
HAVING count(*) > 1
 ORDER BY count(*) DESC;

ROLLBACK;
