/**
 * Kickoff do Cliente (PR11) — Task "Agendar Kickoff — <Cliente>" criada
 * exatamente uma vez, na primeira conversão comercial real do Client
 * (`LEAD`/`NEGOTIATION` → `ACTIVE`). Efeito colateral pós-ativação,
 * SEMPRE best-effort: nunca desfaz nem bloqueia a ativação que o
 * originou — quem chama `ensureKickoffTask` é responsável por capturar
 * a exceção e nunca deixá-la reverter o Client já ativado (ver auditoria
 * PR11, §14/§17).
 *
 * Fonte de verdade da origem: SEMPRE estruturada (`contractId` ou
 * `proposalId`, resolvidos server-side pelo chamador — nunca "o último
 * Deal/contrato deste Client"). O `dealId`, quando existe, também vem
 * JÁ resolvido pelo chamador (Contract.proposalId → Proposal.dealId no
 * caminho de contrato; o próprio Deal já em mãos no caminho de Ganho) —
 * este módulo nunca faz essa travessia sozinho.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { createTask } from "@/lib/tarefas/repository";
import { computeDueDate } from "@/lib/contratos/ativacao";
import type { SpaceId } from "@/lib/spaces/config";

export type KickoffOrigin =
  | { kind: "contract"; contractId: string; proposalId?: string | null }
  | { kind: "proposal"; proposalId: string };

export interface EnsureKickoffTaskInput {
  tenantId: string;
  space: SpaceId;
  clientId: string;
  /** Já resolvido pelo chamador (§6 da auditoria) — `null`/ausente vira
   *  Kickoff client-only, nunca bloqueia a criação da Task. */
  dealId?: string | null;
  origin: KickoffOrigin;
}

/**
 * Lock dedicado, mesmo idioma de `acquireProposalServiceActivationLock`
 * (`contratos/repository.ts`) — key isolada por Client, nunca combinada
 * com `crm-stage-transition`/`contract-create`/`proposal-service-activation`/
 * `meeting-end` na mesma transação (auditoria PR11 §13: nenhum caminho
 * hoje precisa disso, e este lock roda sempre PÓS-COMMIT da ativação
 * principal, nunca aninhado nela).
 */
async function acquireClientKickoffLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  clientId: string,
): Promise<void> {
  const key = `client-kickoff:${tenantId}:${space}:${clientId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Idempotência (auditoria PR11 §3 — ajuste obrigatório): NUNCA só
 * `clientId + type`, porque o formulário normal de Tarefas já permite
 * criar uma Task manual `MEETING` pra um Client sem ligação nenhuma com
 * uma ativação — essa Task manual não pode bloquear o Kickoff de
 * verdade nem ser confundida com ele. A âncora real é o campo de origem
 * estruturado (`contractId` ou `proposalId`), que só EXISTE numa Task
 * criada por este próprio helper.
 */
function idempotencyWhere(
  clientId: string,
  origin: KickoffOrigin,
): Prisma.TaskWhereInput {
  return {
    clientId,
    type: "MEETING",
    deletedAt: null,
    ...(origin.kind === "contract"
      ? { contractId: origin.contractId }
      : { proposalId: origin.proposalId }),
  };
}

/**
 * Cria a Task de Kickoff se, e somente se: (a) o Client revalidado sob o
 * lock ainda está ACTIVE no MESMO tenant/space (nunca confia num
 * snapshot de antes do lock — pode ter sido desativado/apagado entre a
 * ativação e esta chamada), e (b) nenhuma Task com a MESMA origem
 * estruturada já existe. Fail-open sem Deal (Kickoff client-only);
 * fail-closed se o Client não bater na revalidação (sem Kickoff).
 *
 * `createTask` não participa de `$transaction` (usa o client global do
 * Prisma — mesmo motivo documentado em `activateServicesForPaidProposal`)
 * — roda FORA do `tx` que segura o lock, mas ainda sob a proteção dele
 * (a conexão do `tx` fica aberta até este callback terminar, serializando
 * qualquer chamada concorrente pro MESMO Client no `pg_advisory_xact_lock`).
 */
export async function ensureKickoffTask(
  input: EnsureKickoffTaskInput,
): Promise<void> {
  const { tenantId, space, clientId, origin } = input;
  const dealId = input.dealId ?? null;

  await prisma.$transaction(async (tx) => {
    await acquireClientKickoffLock(tx, tenantId, space, clientId);

    const client = await tx.client.findFirst({
      where: {
        id: clientId,
        tenantId,
        space,
        deletedAt: null,
        status: "ACTIVE",
      },
      select: { id: true, companyName: true },
    });
    if (!client) return; // não está mais ACTIVE / fora de escopo / apagado

    const existing = await tx.task.findFirst({
      where: idempotencyWhere(clientId, origin),
      select: { id: true },
    });
    if (existing) return;

    // Deal revalidado no MESMO tenant/space antes de emprestar o
    // assigneeId — nunca confia no dealId cru sem reler (mesmo princípio
    // de advanceDealAfterInitialChargeSettled). Hotfix (revisão): a Task
    // só recebe `dealId` quando a releitura CONFIRMA o Deal no mesmo
    // escopo — antes, um `dealId` fora de escopo (nunca deveria acontecer
    // hoje, já que todo chamador já resolve o Deal escopado antes de
    // chamar `ensureKickoffTask`, mas isto é defesa em profundidade) só
    // deixava de emprestar o `assigneeId`, e mesmo assim era gravado cru
    // na Task — inconsistente com o resto do módulo (§16 da auditoria).
    let assigneeId: string | undefined;
    let resolvedDealId: string | null = null;
    if (dealId) {
      const deal = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
        select: { assigneeId: true },
      });
      if (deal) {
        resolvedDealId = dealId;
        assigneeId = deal.assigneeId ?? undefined;
      }
    }

    await createTask(
      {
        title: `Agendar Kickoff — ${client.companyName}`,
        description:
          "Marcar a reunião de kickoff com o cliente para alinhar escopo, prazos e responsáveis.",
        type: "MEETING",
        priority: "MEDIUM",
        dueDate: computeDueDate(new Date(), 1).toISOString().slice(0, 10),
        clientId,
        ...(resolvedDealId ? { dealId: resolvedDealId } : {}),
        ...(assigneeId ? { assigneeId } : {}),
        ...(origin.kind === "contract"
          ? {
              contractId: origin.contractId,
              ...(origin.proposalId ? { proposalId: origin.proposalId } : {}),
            }
          : { proposalId: origin.proposalId }),
      },
      undefined,
      space,
    );
  });
}
