-- Recuperação manual do histórico arquivado por down.sql (Feature-068.2, E1).
-- Não é executada pelo `migrate deploy`.
--
-- Pré-requisito: a migration foi REAPLICADA (a tabela da aplicação existe, com
-- o trigger de guarda). Troque o nome do arquivo abaixo pelo que o NOTICE do
-- down.sql informou (lista: \dt rollback_archive.*) e rode uma vez por arquivo.
--
-- O que faz, sem presumir preço:
--  * copia cada vigência arquivada de volta, com id próprio e determinístico
--    (rodar de novo não duplica: a linha já restaurada é pulada);
--  * a vigência que estava ABERTA na reversão volta FECHADA em "archivedAt":
--    entre a reversão e a reaplicação o custo não foi versionado, então esse
--    intervalo fica sem vigência (custo desconhecido), nunca com o preço
--    antigo esticado;
--  * linha de recurso que não existe mais (ou mudou de tenant/espaço) não volta
--    e é contada no NOTICE — o arquivo continua intacto para consulta;
--  * o trigger de guarda continua valendo: qualquer sobreposição aborta tudo.
--
-- O arquivo NÃO é apagado aqui. Depois de conferir, remova-o à parte, se quiser.
BEGIN;

DO $$
DECLARE
  archive TEXT := 'ExternalAddonCostVersion_068_2_e1_PREENCHER';
  total INTEGER;
  restored INTEGER;
BEGIN
  IF to_regclass(format('rollback_archive.%I', archive)) IS NULL THEN
    RAISE EXCEPTION 'Arquivo rollback_archive.% não existe', archive;
  END IF;
  IF to_regclass('public."ExternalAddonCostVersion"') IS NULL THEN
    RAISE EXCEPTION 'Reaplique a migration antes de restaurar';
  END IF;

  EXECUTE format('SELECT count(*) FROM rollback_archive.%I', archive) INTO total;

  EXECUTE format($sql$
    INSERT INTO "ExternalAddonCostVersion" (
      "id", "tenantId", "space", "externalAddonId", "costAmount",
      "costCurrency", "exchangeRateToBRL", "costBillingMode", "capacityUnits",
      "effectiveFrom", "effectiveTo", "source", "createdById", "createdAt"
    )
    SELECT
      'ecv-restored-' || md5(%L || ':' || a."id"),
      a."tenantId", a."space", a."externalAddonId", a."costAmount",
      a."costCurrency", a."exchangeRateToBRL",
      a."costBillingMode"::"ExternalAddonCostBillingMode", a."capacityUnits",
      a."effectiveFrom", COALESCE(a."effectiveTo", a."archivedAt"),
      a."source"::"ExternalAddonCostVersionSource", a."createdById",
      a."createdAt"
    FROM rollback_archive.%I a
    JOIN "ExternalAddon" e
      ON e."id" = a."externalAddonId"
     AND e."tenantId" = a."tenantId"
     AND e."space" = a."space"
    WHERE COALESCE(a."effectiveTo", a."archivedAt") > a."effectiveFrom"
      -- Já restaurada: pula ANTES do insert (o trigger de sobreposição roda
      -- antes do ON CONFLICT e recusaria a cópia repetida).
      AND NOT EXISTS (
        SELECT 1 FROM "ExternalAddonCostVersion" v
        WHERE v."id" = 'ecv-restored-' || md5(%L || ':' || a."id")
      )
    ORDER BY a."externalAddonId", a."effectiveFrom"
    ON CONFLICT ("id") DO NOTHING
  $sql$, archive, archive, archive);
  GET DIAGNOSTICS restored = ROW_COUNT;

  RAISE NOTICE 'rollback_archive.%: % linha(s) no arquivo, % restaurada(s) agora (o resto já estava restaurado, é de recurso inexistente ou tinha intervalo vazio)',
    archive, total, restored;
END
$$;

COMMIT;
