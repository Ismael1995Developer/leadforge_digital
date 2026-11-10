-- Reverte a Feature-018.1. Só remove as pipelines SEM negócio; pipeline com
-- negócio (criado pela equipe) é mantida e o script avisa em vez de apagar.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Deal" d
    JOIN "Pipeline" p ON p."id" = d."pipelineId"
    WHERE p."name" IN ('SaaS Gestão', 'ERP Jurídico') AND p."space" = 'marketing'
  ) THEN
    RAISE NOTICE 'Há negócios em SaaS Gestão/ERP Jurídico: as pipelines foram mantidas.';
  ELSE
    DELETE FROM "Pipeline"
    WHERE "name" IN ('SaaS Gestão', 'ERP Jurídico') AND "space" = 'marketing';
  END IF;
END $$;

DROP INDEX IF EXISTS "Deal_tenantId_space_saasOrganizationId_key";
ALTER TABLE "Deal" DROP CONSTRAINT IF EXISTS "Deal_saasOrganizationId_fkey";
ALTER TABLE "Deal" DROP COLUMN IF EXISTS "saasOrganizationId";
