/**
 * Organização de um escritório do Legispro, para as rotas de máquina da ponte
 * Legispro → LeadForge (IA, Feature-027.5; anúncios, Bug-033). O slug do tenant
 * é `org-<organizationId>`; vale só se a organização existe e tem o produto
 * `erp_juridico`. Chamar DEPOIS de `platformSecretValid`.
 */
import type { PrismaClient } from "@prisma/client";

import { organizationIdFromTenantSlug } from "./platform-auth";

export const LEGISPRO_PRODUCT_KEY = "erp_juridico" as const;

/** Id da organização do slug, vinculada ao Legispro; `null` se não. */
export async function legisproOrganizationForSlug(
  db: PrismaClient,
  slug: unknown,
): Promise<string | null> {
  const id = organizationIdFromTenantSlug(slug);
  if (!id) return null;
  const binding = await db.saasOrganizationProduct.findFirst({
    where: { organizationId: id, product: { key: LEGISPRO_PRODUCT_KEY } },
    select: { organizationId: true },
  });
  return binding?.organizationId ?? null;
}
