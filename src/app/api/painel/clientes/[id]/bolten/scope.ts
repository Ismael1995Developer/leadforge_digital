import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import type { BoltenClientScope } from "@/lib/integracoes/bolten-link";

/** Tenant e espaço sempre da sessão; do request só vem o id do cliente. */
export async function boltenScope(
  clientId: string,
): Promise<BoltenClientScope> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  return { tenantId, space, clientId };
}
