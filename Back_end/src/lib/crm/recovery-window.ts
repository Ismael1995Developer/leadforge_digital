/**
 * Janela de recuperação da renegociação (PR 8) — módulo isolado de
 * propósito: `crm/repository.ts` já importa de `comercial/follow-up.ts`
 * (`cancelProposalFollowUps`), então colocar a lógica de reset aqui em
 * `crm/repository.ts` criaria um import circular assim que
 * `comercial/follow-up.ts` precisasse chamá-la de volta ao concluir um
 * follow-up (que é exatamente um dos sinais de recuperação, §8/§9 do
 * pedido original do PR 8). Este arquivo não importa de `crm/repository.ts`
 * nem de `comercial/follow-up.ts` — só de `prisma`, `comercial/eventos` e
 * do lock compartilhado `./stage-lock` — pra ser seguro dos dois lados
 * chamarem sem ciclo.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { acquireStageTransitionLock } from "./stage-lock";

export const RECOVERY_WINDOW_DAYS = 7;
export const RECOVERY_WINDOW_MS = RECOVERY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * Núcleo do reset — releitura fresca + escrita condicional — SEM adquirir
 * o lock (o chamador precisa já estar dentro de uma transação que adquiriu
 * `acquireStageTransitionLock` pro MESMO `dealId`, ANTES de chamar isto).
 *
 * Hotfix final PR 8 (item 4): extraído da função standalone abaixo pra
 * permitir que o sinal de recuperação em si (a escrita que prova a
 * recuperação — criar a Proposal nova, marcar o follow-up como concluído)
 * e o reset do deadline committem JUNTOS, na MESMA transação/lock — nunca
 * em dois passos separados. Dois passos separados abrem uma janela real:
 * o sinal já commitou, mas se o sweep automático de LOST pegar o lock do
 * Deal ANTES do segundo passo (o reset) rodar, ele vê o deadline ainda
 * vencido e perde o negócio mesmo a recuperação já tendo, na prática,
 * acontecido.
 *
 * Devolve `true` se resetou (pra quem chamou decidir se loga o evento —
 * `logCommercialEvent` não aceita `tx`, então o log em si continua sendo
 * um passo pós-commit best-effort, como todo log deste módulo; só o DADO
 * que o cron lê pra decidir LOST — o próprio `proposalRecoveryDeadline` —
 * precisa ser atômico com o sinal).
 */
export async function resetProposalRecoveryDeadlineWithinLock(
  tx: Prisma.TransactionClient,
  dealId: string,
  tenantId: string,
  space: string,
): Promise<boolean> {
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
    return false;
  }
  await tx.deal.update({
    where: { id: dealId },
    data: {
      proposalRecoveryDeadline: new Date(Date.now() + RECOVERY_WINDOW_MS),
    },
  });
  return true;
}

/**
 * "Origem do sinal" pro reset da janela de recuperação (PR 8, §8/§9) —
 * nunca um sweep sai consultando eventos pra inferir recuperação: quem
 * GERA o sinal chama isto (ou, preferencialmente — hotfix final PR 8, item
 * 4 — `resetProposalRecoveryDeadlineWithinLock` dentro da PRÓPRIA
 * transação do sinal) sob o MESMO lock de transição de etapa do Deal
 * usado por `moveDealToRenegotiation`/`markDealLostWithReason`/o sweep
 * automático — assim a corrida entre "sinal de recuperação chegando" e
 * "cron decidindo LOST" fica sempre serializada pelo mesmo recurso.
 *
 * Wrapper standalone (abre sua PRÓPRIA transação+lock) — mantido pra quem
 * não precisa/consegue unir o reset à transação do próprio sinal. Nunca
 * lança: é bookkeeping secundário que não pode derrubar a ação principal.
 */
export async function resetProposalRecoveryDeadlineIfActive(
  dealId: string,
  tenantId: string,
  space: string,
): Promise<void> {
  const reset = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);
      return resetProposalRecoveryDeadlineWithinLock(
        tx,
        dealId,
        tenantId,
        space,
      );
    },
    { timeout: 15_000 },
  );

  if (reset) {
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
