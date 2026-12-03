/**
 * Contratação confirmada do `erp_juridico`, para a ponte com o LegisPro.
 *
 * O LegisPro reinicia o "Guia Inteligente" (aprendizado do escritório) só
 * numa NOVA contratação. Para ele distinguir isso de renovação, regularização
 * de pagamento, upgrade ou reenvio, a ponte manda a contratação vigente:
 *
 * - `id`: o id da `SaasSubscription` paga vigente. Um por contratação:
 *   renovação (novas cobranças), atraso regularizado (past_due → active) e
 *   upgrade/downgrade (mesma linha, `packageCode` muda) NÃO trocam o id.
 *   Só `subscribe` cria outra assinatura, depois de uma encerrada ou
 *   reembolsada. É opaco, sem valor, e não revela dado do cliente.
 * - `confirmedAt`: momento do PRIMEIRO pagamento confirmado dela. Ordena
 *   eventos fora de ordem no LegisPro (uma contratação antiga que chegue
 *   depois de uma nova é ignorada lá).
 * - `packageCode`: pacote vigente, só como contexto (o LegisPro não decide
 *   nada por ele; os módulos já vão em `modules`).
 *
 * Sem valores, preços, ciclo de cobrança, cupom ou dados do pagador.
 * Assinatura sem pagamento confirmado (pending_payment, abandoned), isenção
 * e teste não geram contratação: ficam sem `hiring` e o LegisPro não reinicia.
 */

import type { PrismaClient } from "@prisma/client";
import { PAID_STATUSES } from "../saas-billing/state-machine";

export interface LegisproHiring {
  id: string;
  confirmedAt: string;
  packageCode?: string;
}

type Db = Pick<PrismaClient, "saasSubscription">;

export interface HiringSubscriptionRow {
  id: string;
  packageCode: string;
  charges: Array<{ paidAt: Date | null }>;
}

/** Pura: monta o `hiring` de uma assinatura paga vigente, ou `null`. */
export function hiringFromSubscription(
  sub: HiringSubscriptionRow | null | undefined,
): LegisproHiring | null {
  if (!sub) return null;
  const paid = sub.charges
    .map((c) => c.paidAt)
    .filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (!paid) return null;
  return {
    id: sub.id,
    confirmedAt: paid.toISOString(),
    packageCode: sub.packageCode,
  };
}

/**
 * A contratação paga mais recente da organização no produto. Uma consulta.
 * Nunca lança para quem chama? Lança: o chamador (sync) trata como "sem
 * hiring nesta rodada" e a próxima rodada repete.
 */
export async function loadConfirmedHiring(
  db: Db,
  organizationId: string,
  productKey = "erp_juridico",
): Promise<LegisproHiring | null> {
  const sub = await db.saasSubscription.findFirst({
    where: {
      organizationId,
      product: { key: productKey },
      status: { in: [...PAID_STATUSES] },
      charges: { some: { paidAt: { not: null } } },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      packageCode: true,
      charges: {
        where: { paidAt: { not: null } },
        orderBy: { paidAt: "asc" },
        take: 1,
        select: { paidAt: true },
      },
    },
  });
  return hiringFromSubscription(sub);
}
