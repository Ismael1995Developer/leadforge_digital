/**
 * Resolução de tenant do Precifica.
 *
 * O módulo usava `const TENANT_ID = "leadforge"` em cinco arquivos. Com um
 * cliente só isso nunca doeu; num segundo inquilino, ele leria os parâmetros
 * de precificação, o catálogo e o custo/hora do primeiro.
 *
 * Duas portas, iguais às do Financeiro e pelo mesmo motivo:
 *
 * - `resolvePricingTenantId()` — o tenant da sessão autenticada, resolvido no
 *   servidor. Usada por tudo que nasce de uma requisição do painel.
 * - `systemPricingTenantId()` — para cron, rota de máquina e recálculo em
 *   lote, que não têm sessão. O nome existe para que usar o padrão seja uma
 *   decisão VISÍVEL na linha de quem chama, nunca um efeito colateral.
 *
 * Trocar por `getCurrentTenantId()` puro não serviria: aquela função cai no
 * tenant padrão quando não acha nada, e num módulo que calcula preço a partir
 * de custo um fallback silencioso é pior que um erro.
 */

import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { getAdminAccess } from "@backend/lib/tenant/ownership";

/**
 * Tenant da requisição atual — o da sessão, resolvido no servidor.
 *
 * `getAdminAccess()` já garante o que importa aqui: um usuário comum fica no
 * PRÓPRIO tenant, e só o Master alcança outro, num alvo que ele declarou e
 * que foi conferido como existente e ativo. O cookie escolhe destino, nunca
 * concede privilégio. Nada disso vem do navegador como verdade.
 *
 * Por que NÃO exigir `TenantMembership` aqui, como o Financeiro exige: são
 * riscos diferentes. O Financeiro trata dinheiro e remuneração, e lá a prova
 * de vínculo é barata e certa. Precificação é lida por planejamento,
 * comercial e relatórios — inclusive para usuários que não têm linha de
 * vínculo (no banco de desenvolvimento, 2 dos 6 usuários não têm). Exigir
 * prova de vínculo trancaria essas pessoas fora do planejamento sem impedir
 * nenhum acesso indevido, porque o tenant já está preso ao da sessão.
 *
 * Sem sessão, cai no tenant do sistema: é o caso de cron e rotina em lote. Não
 * é silencioso — quem chama de fora de uma requisição declara o alvo com
 * `systemPricingTenantId()`, e isso fica visível na linha da chamada.
 */
export async function resolvePricingTenantId(): Promise<string> {
  const access = await getAdminAccess();
  if (!access) return systemPricingTenantId();
  return access.tenantId;
}

/**
 * Tenant para execução SEM usuário (cron de recálculo, rota de máquina,
 * sincronização em lote disparada pelo Financeiro).
 */
export function systemPricingTenantId(): string {
  return getDefaultTenantId();
}
