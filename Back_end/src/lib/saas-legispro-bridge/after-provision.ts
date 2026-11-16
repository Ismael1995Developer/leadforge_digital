/**
 * Feature-032.3 — liberação imediata do Legispro depois que a organização é
 * criada pelo cadastro ou ganha o produto ("Adicionar Legispro"): sincroniza o
 * escritório sem esperar o job de 15 min (o `after-settlement` só roda com
 * pagamento confirmado, então não cobre o trial).
 *
 * Chamado DEPOIS do commit, fora da transação: nunca lança, nunca bloqueia
 * quem chama (fire-and-forget) e nunca desfaz a provisão. Se falhar (Legispro
 * fora do ar), o job `saas-legispro-sincronizar` converge depois. Inerte sem
 * LEGISPRO_BRIDGE_URL / LEGISPRO_PLATFORM_SECRET.
 */
import { readBridgeConfig, warnBridgeInertOnce } from "./client";
import { syncOrganizationToLegispro } from "./sync";

export async function syncLegisproForOrganization(
  organizationId: string,
): Promise<void> {
  try {
    if (!readBridgeConfig()) {
      warnBridgeInertOnce();
      return;
    }
    await syncOrganizationToLegispro(organizationId);
  } catch (error) {
    console.error(
      "[legispro-bridge] sincronização pós-provisão falhou:",
      error instanceof Error ? error.message : "erro",
    );
  }
}

/** Dispara sem esperar. */
export function notifyLegisproAfterProvision(organizationId: string): void {
  void syncLegisproForOrganization(organizationId);
}
