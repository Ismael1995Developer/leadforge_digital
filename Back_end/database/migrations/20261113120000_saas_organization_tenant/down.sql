-- Reversão manual da Feature-017.2 (não é executada pelo `migrate deploy`).
-- Só remove o vínculo organização → tenant. Os Tenants e TenantMemberships já
-- criados para organizações NÃO são apagados aqui (ficam sem uso; remover só
-- com decisão do dono). Nenhum dado da agência é tocado. Depois, apagar a
-- linha desta migration em `_prisma_migrations`.
BEGIN;
ALTER TABLE "SaasOrganization" DROP CONSTRAINT IF EXISTS "SaasOrganization_tenantId_fkey";
DROP INDEX IF EXISTS "SaasOrganization_tenantId_key";
ALTER TABLE "SaasOrganization" DROP COLUMN IF EXISTS "tenantId";
COMMIT;
