/**
 * Resolução de tenant do Financeiro.
 *
 * O módulo usava `TENANT_ID = "leadforge"` como constante: toda consulta de
 * dinheiro era presa a um tenant fixo. Com um cliente só isso nunca doeu, mas
 * o segundo tenant leria o caixa do primeiro.
 *
 * Trocar por `getCurrentTenantId()` puro não bastaria: aquela função cai no
 * tenant padrão quando não acha nada (`lib/tenant/context.ts`), e num módulo
 * financeiro um fallback silencioso é pior que um erro — grava no caixa
 * errado sem ninguém perceber. Aqui a ausência de tenant é RECUSA.
 *
 * Duas portas, ambas explícitas:
 *
 * - `assertFinanceTenantId()` — confirma que a pessoa pertence ao tenant (ou
 *   é Master). Chamada UMA vez por requisição, pelo guard.
 * - `systemFinanceTenantId()` — para cron e automação, que não têm sessão.
 *   O nome existe para que usar o padrão seja uma decisão visível no código,
 *   nunca um efeito colateral.
 *
 * Por que o guard e não o repositório: a verificação custa duas consultas e
 * uma leitura de sessão. Feita lá embaixo, ela repetia por chamada — a rota
 * de listagem dispara lista e indicadores em paralelo, então o mesmo tenant
 * era reconferido em duplicidade a cada request. Resolver uma vez na borda e
 * descer o resultado é mais barato e, sobretudo, deixa a camada de dados sem
 * acesso à sessão: ela recebe o tenant, nunca o descobre sozinha.
 */

import { getDefaultTenantId } from "@backend/lib/tenant/default";

/**
 * Confirma no banco o tenant que o guard resolveu.
 *
 * A regra mora em `lib/tenant/assert-membership.ts` — o Precifica precisa da
 * mesma, e duas cópias de uma checagem de autorização divergem em silêncio.
 * Este nome permanece porque é a porta do Financeiro.
 */
export { assertTenantMembership as assertFinanceTenantId } from "@backend/lib/tenant/assert-membership";
export type { TenantClaim as FinanceTenantClaim } from "@backend/lib/tenant/assert-membership";

/**
 * Tenant para execução SEM usuário (cron, webhook, automação).
 *
 * Continua sendo o tenant padrão, mas agora quem o usa precisa dizer isso em
 * voz alta chamando esta função — a diferença entre um padrão assumido e um
 * padrão declarado.
 */
export function systemFinanceTenantId(): string {
  return getDefaultTenantId();
}
