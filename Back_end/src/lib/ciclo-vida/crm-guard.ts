/**
 * Trava das etapas do ciclo de vida no CRM. Módulo-folha (só Prisma + regra
 * pura) para `crm/repository.ts` importar sem ciclo.
 *
 * As etapas do ciclo refletem teste e pagamento: só o servidor as move
 * (`ciclo-vida/repository.ts`). Arrastar o card ou editar a etapa no modal
 * para dentro ou para fora delas é recusado — liberar um cliente porque
 * alguém arrastou o card seria tratar o CRM como fonte da verdade.
 */

import type { Prisma } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api";
import { isLifecycleManagedSlug } from "./status";
import { LIFECYCLE_STAGE_SLUG } from "./types";

export const LIFECYCLE_MANUAL_MOVE_MESSAGE =
  "Esta etapa é do ciclo de vida do cliente: o sistema move o negócio sozinho conforme o teste e os pagamentos. Não dá para arrastar o card para ela nem tirá-lo dela.";

export async function assertManualStageChangeAllowed(
  tx: Prisma.TransactionClient,
  params: {
    from: { slug: string | null | undefined; pipelineId: string | null };
    to: { slug: string; pipelineId: string };
  },
): Promise<void> {
  const pipelineIds = [
    isLifecycleManagedSlug(params.from.slug) ? params.from.pipelineId : null,
    isLifecycleManagedSlug(params.to.slug) ? params.to.pipelineId : null,
  ].filter((id): id is string => Boolean(id));
  if (pipelineIds.length === 0) return;

  // Só vale no pipeline do ciclo (o que tem "Aguardando pagamento"): uma
  // etapa "Ativo" criada à mão noutro pipeline continua livre.
  const lifecycleStages = await tx.pipelineStage.count({
    where: {
      pipelineId: { in: pipelineIds },
      slug: LIFECYCLE_STAGE_SLUG.AWAITING_PAYMENT,
    },
  });
  if (lifecycleStages > 0) {
    throw new BadRequestError(LIFECYCLE_MANUAL_MOVE_MESSAGE);
  }
}
