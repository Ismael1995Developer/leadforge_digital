/**
 * Abandono de checkout self-service (PR 4E.8).
 *
 * "Checkout iniciado" é intenção: o Deal existe, nada foi cobrado (a Invoice só
 * nasce no passo de pagamento) e nenhum direito foi concedido. Quando o negócio
 * fica parado nessa etapa além do prazo, a rotina APENAS registra o abandono
 * (`checkout.abandoned`, uma vez por negócio) e deixa a próxima ação de
 * follow-up para a equipe. Nunca apaga o Deal, nunca cria cobrança e nunca
 * move o negócio de etapa: o histórico fica e o cliente ainda pode voltar pelo
 * link (o token expira em 48h; o negócio continua aberto para novo contato).
 *
 * Quem já recebeu a cobrança (etapa "Aguardando pagamento") fica sob a
 * política do ciclo de vida (atraso → somente leitura → suspenso).
 *
 * Idempotente: o marco `checkout.abandoned` impede o segundo registro.
 */

import { prisma } from "@backend/lib/prisma";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { CHECKOUT_STAGE_SLUG } from "@backend/lib/ciclo-vida/types";

const TENANT_ID = "leadforge";
export const CHECKOUT_ABANDON_AFTER_DAYS = 3;
const BATCH = 500;

export interface AbandonmentSweepResult {
  evaluated: number;
  abandoned: number;
}

export async function sweepAbandonedCheckouts(
  space: string,
  options: { now?: Date; afterDays?: number } = {},
): Promise<AbandonmentSweepResult> {
  const now = options.now ?? new Date();
  const limit = new Date(
    now.getTime() -
      (options.afterDays ?? CHECKOUT_ABANDON_AFTER_DAYS) * 86_400_000,
  );

  const deals = await prisma.deal.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
      stage: { notIn: ["WON", "LOST"] },
      pipelineStage: { slug: CHECKOUT_STAGE_SLUG },
      createdAt: { lt: limit },
    },
    select: { id: true, interest: true, metadata: true },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });

  let abandoned = 0;
  for (const deal of deals) {
    const metadata =
      deal.metadata &&
      typeof deal.metadata === "object" &&
      !Array.isArray(deal.metadata)
        ? (deal.metadata as Record<string, unknown>)
        : {};
    // Só compra self-service (venda congelada): converte-se de Prospecção
    // também carrega o marco, e é exatamente o caso de follow-up.
    if (!metadata.purchase) continue;

    const done = await prisma.$transaction(async (tx) => {
      const already = await tx.commercialFlowEvent.findFirst({
        where: {
          tenantId: TENANT_ID,
          space,
          dealId: deal.id,
          type: "checkout.abandoned",
        },
        select: { id: true },
      });
      if (already) return false;
      await recordCommercialEventTx(tx, {
        tenantId: TENANT_ID,
        space,
        type: "checkout.abandoned",
        message: `Checkout abandonado: sem pagamento há mais de ${options.afterDays ?? CHECKOUT_ABANDON_AFTER_DAYS} dias.`,
        dealId: deal.id,
      });
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          nextAction: `Follow-up de checkout abandonado${deal.interest ? ` (${deal.interest})` : ""}`,
          nextActionAt: now,
        },
      });
      return true;
    });
    if (done) abandoned += 1;
  }
  return { evaluated: deals.length, abandoned };
}
