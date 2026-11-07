/**
 * Chaves de lock consultivo do billing SaaS, num módulo só para que quem as usa
 * (repositório, transição, aplicação de versão) não dependa um do outro.
 *
 * Ordem canônica (nunca invertida):
 *   1. `saas-sub-intent:<org>:<produto>` — só quem pode criar ou decidir sem
 *      assinatura viva (criação, agendar, cancelar, consentir, Free);
 *   2. `saas-sub:<id>` — tudo que mexe numa assinatura (job, webhook,
 *      conciliação, pagamento, mudanças, aplicação da versão);
 *   3. linhas, sempre na ordem cobrança → assinatura → transição → vínculo.
 * Com assinatura viva, a aplicação NUNCA pega o intent depois do `sub`.
 */

import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export async function lockSubscription(tx: Tx, subscriptionId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-sub:${subscriptionId}`}))`;
}

export async function lockIntent(
  tx: Tx,
  organizationId: string,
  productKey: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-sub-intent:${organizationId}:${productKey}`}))`;
}
