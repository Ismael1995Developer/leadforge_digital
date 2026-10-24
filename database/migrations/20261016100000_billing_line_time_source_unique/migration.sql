-- Uma sessão (TaskTimeEntry) só pode estar em UM fechamento ativo, qualquer
-- que seja o tipo da linha (TICKET_TIME ou PROJECT_TIME). O índice anterior,
-- por (tenantId, sourceType, sourceId), deixava a mesma sessão entrar como
-- chamado e como projeto. Taxas fixas (sourceId = ProjectPlan.id) ficam de
-- fora de propósito: continuam únicas por tipo.
--
-- Aditiva. Rollback: DROP INDEX "BillingLine_active_time_source_key";
-- Pré-condição: nenhuma sessão ativa em dois fechamentos (conferida abaixo —
-- se houver, a migration PARA com a lista, em vez de escolher uma linha).

DO $$
DECLARE
  dup_count integer;
BEGIN
  SELECT count(*) INTO dup_count FROM (
    SELECT "tenantId", "sourceId"
    FROM "BillingLine"
    WHERE "releasedAt" IS NULL
      AND "sourceType" IN ('PROJECT_TIME', 'TICKET_TIME')
    GROUP BY "tenantId", "sourceId"
    HAVING count(*) > 1
  ) d;
  IF dup_count > 0 THEN
    RAISE EXCEPTION
      'BillingLine: % sessão(ões) ativa(s) em mais de um fechamento — resolver antes (cancelar o fechamento duplicado).',
      dup_count;
  END IF;
END $$;

CREATE UNIQUE INDEX "BillingLine_active_time_source_key"
  ON "BillingLine" ("tenantId", "sourceId")
  WHERE "releasedAt" IS NULL AND "sourceType" IN ('PROJECT_TIME', 'TICKET_TIME');
