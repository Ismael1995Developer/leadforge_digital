/**
 * Bug-021 (I.2): para onde vai uma sessão que chegou ao painel da agência.
 * Decisão pura sobre o resultado do classificador; o layout só executa.
 *
 * - `agency`: segue.
 * - `tenant` (conta SaaS com tenant próprio): a casa dela é `/flow`.
 * - rascunho sem tenant (`signup_not_provisioned`): `/cadastro/painel`.
 * - Qualquer outro `denied` (vínculo revogado, ambíguo, conta inativa): não
 *   há casa para onde mandar. Redirecionar para `/login` formaria laço
 *   (o login manda sessão ativa de volta ao painel), então mostra-se aviso.
 *
 * O `saasSignup` do JWT só adianta o redirecionamento no middleware (sem
 * banco); esta decisão, no servidor, é a autoridade.
 */

import type { ActorTenancy } from "./actor-tenancy";

export type PanelAccess =
  | { action: "allow" }
  | { action: "redirect"; to: string }
  | { action: "deny" };

/** Casa do rascunho de cadastro (ainda sem organização provisionada). */
export const SAAS_HOME_PATH = "/cadastro/painel";
/** Casa do cliente SaaS com tenant próprio (Feature-017.6). */
export const FLOW_HOME_PATH = "/flow";

export function panelAccessFor(tenancy: ActorTenancy): PanelAccess {
  if (tenancy.kind === "agency") return { action: "allow" };
  if (tenancy.kind === "tenant") {
    return { action: "redirect", to: FLOW_HOME_PATH };
  }
  if (tenancy.reason === "signup_not_provisioned") {
    return { action: "redirect", to: SAAS_HOME_PATH };
  }
  return { action: "deny" };
}
