/**
 * Feature-024.9 — liberação imediata: logo depois que um pagamento SaaS é
 * confirmado (webhook ou conciliação), sincroniza o Legispro daquela organização
 * sem esperar o job de 15 min.
 *
 * Chamado DEPOIS do commit, fora da transação de cobrança: nunca lança, nunca
 * bloqueia quem chama (fire-and-forget) e nunca toca em dinheiro. Se falhar
 * (Legispro fora do ar), o job `saas-legispro-sincronizar` converge depois.
 * Inerte sem LEGISPRO_BRIDGE_URL / LEGISPRO_PLATFORM_SECRET e para produtos que
 * não são o `erp_juridico`.
 */
import { prisma } from "@backend/lib/prisma";
import { readBridgeConfig, warnBridgeInertOnce } from "./client";
import { syncOrganizationToLegispro } from "./sync";

export async function syncLegisproForSubscription(
  subscriptionId: string,
): Promise<void> {
  try {
    if (!readBridgeConfig()) {
      warnBridgeInertOnce();
      return;
    }
    const subscription = await prisma.saasSubscription.findUnique({
      where: { id: subscriptionId },
      select: { organizationId: true, product: { select: { key: true } } },
    });
    if (!subscription || subscription.product.key !== "erp_juridico") return;
    await syncOrganizationToLegispro(subscription.organizationId);
  } catch (error) {
    console.error(
      "[legispro-bridge] sincronização pós-pagamento falhou:",
      error instanceof Error ? error.message : "erro",
    );
  }
}

/** Dispara sem esperar. */
export function notifyLegisproAfterSettlement(subscriptionId: string): void {
  void syncLegisproForSubscription(subscriptionId);
}
