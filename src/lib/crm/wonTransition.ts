/**
 * Serviço de domínio: efeitos colaterais de uma transição REAL para WON
 * (etapa anterior != WON, nova etapa == WON). Chamado pelos 3 pontos de
 * entrada que podem mover um negócio pra Ganho — edição via modal/API
 * (`updateDeal`), drag-and-drop no Kanban (`moveDeal`) e aceite público de
 * proposta (`markDealWon`), todos em `./repository` — pra garantir que os
 * três apliquem exatamente a mesma regra, em vez de cada um reimplementar a
 * sua. Centralizar aqui é o que torna essa regra testável isoladamente uma
 * única vez em vez de nos 3 fluxos que a disparam.
 *
 * Regra: o Client vinculado (se em status de pré-conversão — `LEAD` ou
 * `NEGOTIATION`) vira `ACTIVE` na MESMA transação Prisma que atualiza o Deal
 * — nunca como uma segunda escrita solta que poderia aplicar só uma das duas
 * se o processo caísse no meio do caminho. `PAUSED`/`CANCELLED` nunca são
 * reativados automaticamente por um Deal ganho — ficam de fora do `where` de
 * propósito. A atualização também escopa por `tenantId`/`space` (não confia
 * só no `id`, defesa em profundidade contra um soft-FK — `Deal.clientId` não
 * tem `@relation` — apontando pro escopo errado). O envio do Purchase pra
 * Meta CAPI (`@/lib/tracking/crmPurchase`) acontece DEPOIS, fora desta
 * transação — só depois que o commit confirma que o negócio really virou WON
 * (ver `notifyDealAutomation` em `./repository`).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import { logCommercialEvent } from "@/lib/comercial/eventos";

export interface WonTransitionParams {
  tenantId: string;
  space: SpaceId;
  dealId: string;
  dealTitle: string;
  /** Client vinculado ao Deal — `null`/`undefined` quando não há vínculo. */
  clientId: string | null | undefined;
  /** Operações Prisma que o chamador já ia rodar em `$transaction` (a
   *  atualização do Deal + qualquer reordenação de posição do Kanban). */
  dealOperations: Prisma.PrismaPromise<unknown>[];
  userId?: string;
}

/**
 * Sem `clientId`: não há o que ativar — registra um aviso acionável na
 * timeline do negócio em vez de falhar silenciosamente (a venda continua
 * sendo registrada; só o Purchase da Meta não terá dados de cliente, ver
 * `sendMetaPurchaseForWonDeal`).
 */
export async function applyWonTransitionSideEffects(
  params: WonTransitionParams,
): Promise<unknown[]> {
  const {
    tenantId,
    space,
    dealId,
    dealTitle,
    clientId,
    dealOperations,
    userId,
  } = params;

  if (!clientId) {
    const results = await prisma.$transaction(dealOperations);
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.won_missing_client",
      message: `Negócio "${dealTitle}" foi para Ganho sem cliente vinculado — o Purchase da Meta não pôde ser enviado.`,
      dealId,
      userId,
    });
    return results;
  }

  const results = await prisma.$transaction([
    ...dealOperations,
    prisma.client.updateMany({
      where: {
        id: clientId,
        tenantId,
        space,
        status: { in: ["LEAD", "NEGOTIATION"] },
      },
      data: { status: "ACTIVE" },
    }),
  ]);
  const clientResult = results[results.length - 1] as Prisma.BatchPayload;
  if (clientResult.count > 0) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.client_activated",
      message: "Cliente alterado de Lead para Ativo (negócio ganho).",
      dealId,
      userId,
    });
  }
  return results;
}
