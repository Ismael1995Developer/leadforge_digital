/**
 * Adapter INTERNO do Postiz (5B.6.1) — nenhuma chamada de rede.
 *
 * A LeadForge usa UMA conta Postiz para todos os clientes (um grupo por
 * cliente). "Suspender" um cliente não é desligar nada no Postiz: é a LeadForge
 * deixar de publicar por ele. O estado aplicado da `ProviderOperation`
 * (SUSPEND/REACTIVATE) é a pausa, e quem a respeita é o dispatcher de
 * publicações (`social-publications/postiz-pausa.ts`). Por isso as duas
 * capabilities são `API` (o executor aplica sozinho, na hora) e o adapter só
 * confirma — nunca fala com o Postiz, nunca recebe tenant, espaço ou segredo.
 *
 * Sem PROVISION (o grupo é criado e vinculado à mão, como hoje) e sem CANCEL
 * (cancelado cai em SUSPEND pelo `cancelFallback`). `ClientIntegration` não é
 * tocado.
 */

import type { ProviderAdapter } from "./adapter";

export function postizInternalAdapter(): ProviderAdapter {
  return {
    // Nada a configurar: a pausa é interna à LeadForge.
    isConfigured: () => true,
    async suspend() {},
    async reactivate() {},
  };
}
