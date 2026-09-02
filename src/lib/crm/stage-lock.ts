/**
 * Lock advisory único do Deal (PR 5, estendido no hotfix final do PR 8) —
 * `pg_advisory_xact_lock(hashtext(...)::bigint)`, 1ª instrução dentro da
 * transação, key namespaçada por `crm-stage-transition:<tenant>:<space>:
 * <dealId>`. Serve TODA transição de etapa deste Deal (Concluir
 * Diagnóstico/Qualificação, avanço automático, Renegociar, Marcar como
 * perdido, sweep automático dos 7 dias, `updateDeal`/`moveDeal` quando
 * alteram etapa) e também o reinício da janela de recuperação
 * (`crm/recovery-window.ts`) — é o MESMO recurso lógico (o Deal), então
 * todo mundo precisa disputar a MESMA chave.
 *
 * Extraído para este módulo-folha (hotfix final PR 8, item 5) porque antes
 * existiam DUAS implementações independentes da mesma string de chave
 * (`crm/repository.ts` e `crm/recovery-window.ts`, duplicada de propósito
 * pra evitar um import circular) — risco real de as duas divergirem se
 * alguém mexesse em uma sem lembrar da outra. Este arquivo não importa de
 * `crm/repository.ts` nem de `comercial/follow-up.ts` — só do Prisma — pra
 * continuar seguro dos dois lados importarem sem ciclo.
 */

import type { Prisma } from "@prisma/client";

export async function acquireStageTransitionLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealId: string,
): Promise<void> {
  const key = `crm-stage-transition:${tenantId}:${space}:${dealId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}
