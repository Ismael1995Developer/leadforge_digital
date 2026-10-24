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

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { createTask } from "@backend/lib/tarefas/repository";
import { computeDueDate } from "@backend/lib/contratos/ativacao";
import type { SpaceId } from "@backend/lib/spaces/config";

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
 * Outcome estruturado (correção pós-#294) — mesmo idioma de `ArtifactOutcome`
 * (`propostas/repository.ts`). Chamadores ao vivo (`promoteClientOnContractSignature`,
 * `ensureKickoffTaskAfterWon`) ignoram o retorno — quem precisa dele é a
 * reconciliação, pra distinguir `repaired` de `noop` mesmo sob corrida
 * (outra execução cria a Task entre o preflight do scan e esta chamada).
 */
export type EnsureKickoffTaskOutcome =
  | { kind: "created"; taskId: string }
  | { kind: "existing" }
  | { kind: "not_applicable" };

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
 * Idempotência (correção pós-#294, item 5 — regra de negócio final: **1
 * Kickoff INICIAL por Client**, não 1 por Contract/Proposal). A âncora
 * continua sendo a origem estruturada (nunca `clientId+type` sozinho — o
 * formulário normal de Tarefas permite criar uma Task manual `MEETING`
 * pra um Client sem ligação nenhuma com uma ativação, e essa Task manual
 * NUNCA pode bloquear ou ser confundida com o Kickoff real), mas o
 * critério agora é "já existe QUALQUER Task de Kickoff estruturada deste
 * Client" — `contractId IS NOT NULL OR proposalId IS NOT NULL` — em vez
 * de casar o valor exato da origem atual. Um Client que já ganhou seu
 * Kickoff via Contract nunca ganha um segundo via Deal Ganho depois (ou
 * vice-versa): a Task de agendamento é única na vida do Client, mesmo
 * quando duas ativações reais acontecem em momentos diferentes.
 * Escopado por tenant/space (correção pós-#294, item 4) — sem isso, uma
 * Task de outro tenant/space com a MESMA origem bloquearia um Kickoff
 * local por engano.
 */
function idempotencyWhere(
  tenantId: string,
  space: string,
  clientId: string,
): Prisma.TaskWhereInput {
  return {
    tenantId,
    space,
    clientId,
    type: "MEETING",
    deletedAt: null,
    OR: [{ contractId: { not: null } }, { proposalId: { not: null } }],
  };
}

/**
 * Cria a Task de Kickoff se, e somente se: (a) o Client revalidado sob o
 * lock ainda está ACTIVE no MESMO tenant/space (nunca confia num
 * snapshot de antes do lock — pode ter sido desativado/apagado entre a
 * ativação e esta chamada), e (b) o Client ainda não tem NENHUM Kickoff
 * estruturado anterior (item 5 — 1 por Client, não 1 por origem). Fail-open
 * sem Deal (Kickoff client-only); fail-closed se o Client não bater na
 * revalidação (sem Kickoff).
 *
 * `createTask` não participa de `$transaction` (usa o client global do
 * Prisma — mesmo motivo documentado em `activateServicesForPaidProposal`)
 * — roda FORA do `tx` que segura o lock, mas ainda sob a proteção dele
 * (a conexão do `tx` fica aberta até este callback terminar, serializando
 * qualquer chamada concorrente pro MESMO Client no `pg_advisory_xact_lock`).
 * `tenantId` é repassado explicitamente a `createTask` (item 3 — nunca
 * confia em `getCurrentTenantId()` internamente, que não tem sessão pra
 * resolver em webhook/cron/aceite público).
 */
export async function ensureKickoffTask(
  input: EnsureKickoffTaskInput,
): Promise<EnsureKickoffTaskOutcome> {
  const { tenantId, space, clientId, origin } = input;
  const dealId = input.dealId ?? null;

  return prisma.$transaction(async (tx) => {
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
    if (!client) return { kind: "not_applicable" }; // não está mais ACTIVE / fora de escopo / apagado

    const existing = await tx.task.findFirst({
      where: idempotencyWhere(tenantId, space, clientId),
      select: { id: true },
    });
    if (existing) return { kind: "existing" };

    // Deal revalidado no MESMO tenant/space antes de emprestar o
    // assigneeId — nunca confia no dealId cru sem reler (mesmo princípio
    // de advanceDealAfterInitialChargeSettled). A Task só recebe `dealId`
    // quando a releitura CONFIRMA o Deal no mesmo escopo — um `dealId`
    // fora de escopo (nunca deveria acontecer hoje, já que todo chamador
    // já resolve o Deal escopado antes de chamar `ensureKickoffTask`, mas
    // isto é defesa em profundidade) nunca é gravado cru na Task.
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

    const created = await createTask(
      {
        title: `Agendar Kickoff — ${client.companyName}`,
        description:
          "Marcar a reunião de kickoff com o cliente para alinhar escopo, prazos e responsáveis.",
        type: "MEETING",
        priority: "MEDIUM",
        dueDate: computeDueDate(new Date(), 1).toISOString().slice(0, 10),
        clientId,
        // PR12: primeira reunião pós-conversão — sempre operacional. O
        // Kickoff já garante/revalida `clientId` ACTIVE sob lock; este
        // valor explícito é a mesma classificação, nunca inferida do
        // `type: "MEETING"` sozinho (auditoria PR12 §13 — Meetings podem
        // ser internas ou comerciais também).
        workContext: "CLIENT_OPERATIONAL",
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
      tenantId,
    );
    return { kind: "created", taskId: created.id };
  });
}
