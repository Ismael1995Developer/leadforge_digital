/**
 * Janela de recuperação da renegociação (PR 8) — módulo isolado de
 * propósito: `crm/repository.ts` já importa de `comercial/follow-up.ts`
 * (`cancelProposalFollowUps`), então colocar `resetProposalRecoveryDeadlineIfActive`
 * em `crm/repository.ts` criaria um import circular assim que
 * `comercial/follow-up.ts` precisasse chamá-la de volta ao concluir um
 * follow-up (que é exatamente um dos sinais de recuperação, §8/§9 do
 * pedido). Este arquivo não importa de `crm/repository.ts` nem de
 * `comercial/follow-up.ts` — só de `prisma` e `comercial/eventos` — pra
 * ser seguro dos dois lados chamarem sem ciclo.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { logCommercialEvent } from "@/lib/comercial/eventos";

export const RECOVERY_WINDOW_DAYS = 7;
export const RECOVERY_WINDOW_MS = RECOVERY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * Mesma chave/idioma de `acquireStageTransitionLock` (`crm/repository.ts`)
 * — duplicado aqui de propósito (só esta linha) pra evitar o import
 * circular descrito acima. Se o formato da chave lá mudar, este precisa
 * mudar junto (os dois travam o MESMO recurso lógico — o Deal — e
 * precisam continuar disputando a mesma chave de advisory lock).
 */
async function acquireDealStageLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealId: string,
): Promise<void> {
  const key = `crm-stage-transition:${tenantId}:${space}:${dealId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * "Origem do sinal" pro reset da janela de recuperação (PR 8, §8/§9) —
 * nunca um sweep sai consultando eventos pra inferir recuperação: quem
 * GERA o sinal (criar Proposal nova, concluir follow-up comercial) chama
 * isto diretamente, sob o MESMO lock de transição de etapa do Deal usado
 * por `moveDealToRenegotiation`/`markDealLostWithReason`/o sweep
 * automático — assim a corrida entre "sinal de recuperação chegando" e
 * "cron decidindo LOST" fica sempre serializada pelo mesmo recurso
 * (concorrência §9 do pedido: "não considerar leitura sob lock suficiente
 * se o writer concorrente não participa do mesmo lock").
 *
 * No-op silencioso se o Deal não tiver uma janela ativa
 * (`proposalRecoveryDeadline` nulo) ou já estiver WON/LOST —
 * `proposalRecoveryDeadline` só é não-nulo enquanto o Deal está em
 * `renegociacao` (é zerado ao sair da etapa por qualquer caminho — ver
 * `moveDealToRenegotiation`/`advanceDealOnProposalSent`/`updateDeal`/
 * `moveDeal`), então checar só esse campo já basta, sem precisar resolver
 * a stage/slug aqui de novo. Nunca lança: é bookkeeping secundário que não
 * pode derrubar a ação principal (criar a proposta, concluir o follow-up).
 */
export async function resetProposalRecoveryDeadlineIfActive(
  dealId: string,
  tenantId: string,
  space: string,
): Promise<void> {
  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireDealStageLock(tx, tenantId, space, dealId);
      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
        select: { proposalRecoveryDeadline: true, stage: true },
      });
      if (
        !fresh ||
        !fresh.proposalRecoveryDeadline ||
        fresh.stage === "WON" ||
        fresh.stage === "LOST"
      ) {
        return { reset: false as const };
      }
      await tx.deal.update({
        where: { id: dealId },
        data: {
          proposalRecoveryDeadline: new Date(Date.now() + RECOVERY_WINDOW_MS),
        },
      });
      return { reset: true as const };
    },
    { timeout: 15_000 },
  );

  if (outcome.reset) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.recovery_window_reset",
      message:
        "Sinal de recuperação recebido — janela de renegociação reiniciada (+7 dias).",
      dealId,
    });
  }
}
