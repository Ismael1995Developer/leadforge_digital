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

import { ForbiddenError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getDefaultTenantId } from "@/lib/tenant/context";

/** O mínimo que a verificação precisa saber de quem está pedindo. */
export interface FinanceTenantClaim {
  user: { id: string };
  tenantId: string;
  master: boolean;
}

/**
 * Confirma no banco o tenant que o guard resolveu.
 *
 * Recusa quando o tenant não existe, está inativo, ou a pessoa não tem
 * vínculo ativo nele. Master passa por qualquer tenant — mas só no alvo que
 * escolheu explicitamente (`getAdminAccess` resolve isso; o cookie escolhe
 * destino, nunca concede privilégio).
 */
export async function assertFinanceTenantId(
  access: FinanceTenantClaim,
): Promise<string> {
  const tenant = await prisma.tenant.findFirst({
    where: { id: access.tenantId, active: true },
    select: { id: true },
  });
  if (!tenant) {
    throw new ForbiddenError("Tenant não encontrado ou inativo.");
  }

  if (access.master) return tenant.id;

  const vinculo = await prisma.tenantMembership.findFirst({
    where: { tenantId: tenant.id, userId: access.user.id, active: true },
    select: { id: true },
  });
  if (!vinculo) {
    throw new ForbiddenError("Sem vínculo ativo com este tenant.");
  }
  return tenant.id;
}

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
