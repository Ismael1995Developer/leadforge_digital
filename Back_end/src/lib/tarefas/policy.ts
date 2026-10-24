/**
 * Política central de Client obrigatório em Tasks (PR12). Pura, sem I/O —
 * nunca consulta Proposal/Deal/Contract aqui; quem chama já resolveu os
 * campos relevantes (`createTask`/`updateTask`/`spawnNextTaskOccurrence`,
 * todos em `./repository.ts`).
 *
 * `requiresClientForTask` deliberadamente NÃO usa `proposalId` como sinal
 * pra DECIDIR se uma Task é operacional (auditoria PR12 §4): follow-ups
 * comerciais pré-venda (`createProposalFollowUps`, `completeDealFollowUp`,
 * `moveDealToRenegotiation`) também carregam `proposalId`, e não são
 * operacionais — só o `workContext` explícito (setado por quem cria) decide
 * isso pra Tasks de proposta. Também não usa `Task.category` (tipo de
 * trabalho) nem `Proposal.status` atual — uma Proposal que era SENT quando o
 * follow-up nasceu e depois virou ACCEPTED não pode reclassificar
 * retroativamente uma Task histórica.
 *
 * `resolveEffectiveWorkContext` (correção pós-#295, item 1) usa `proposalId`
 * num papel diferente: não pra INFERIR um contexto novo, mas pra TRAVAR um
 * contexto já persistido contra reclassificação arbitrária via PATCH — ver
 * o parâmetro `origin` abaixo.
 */

import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import type { TaskWorkContext } from "./types";

/**
 * `contractId` é um override ESTRUTURAL: uma Task gerada a partir de um
 * contrato assinado é SEMPRE operacional, mesmo que o `workContext`
 * recebido tente dizer o contrário — nunca deixar o caller "forjar"
 * INTERNAL/COMMERCIAL numa Task de contrato pra escapar da exigência de
 * Client. `createTask`/`updateTask` chamam isto ANTES de persistir, e
 * gravam o resultado (nunca o `workContext` bruto do input) no banco.
 *
 * `origin` (correção pós-#295, item 1) é o segundo override, mais fraco que
 * `contractId`: quando a Task já nasceu de uma `proposalId` (ActivityTemplate
 * avulso, Kickoff avulso, ProposalFollowUp) E já tem um `workContext`
 * PERSISTIDO não-nulo, esse valor é travado — nenhum PATCH subsequente pode
 * reclassificá-lo (nem pra CLIENT_OPERATIONAL, nem pra INTERNAL/COMMERCIAL).
 * Só se aplica quando `currentWorkContext` já está setado: uma Task legada
 * com `proposalId` e `workContext=null` (nunca migrada) continua livre pra
 * ser classificada manualmente uma primeira vez. `createTask`/
 * `spawnNextTaskOccorrence` nunca têm um `currentWorkContext` prévio
 * (Task ainda não existe / é um clone de si mesma), então `origin` só entra
 * em jogo de verdade dentro de `updateTask`.
 */
export function resolveEffectiveWorkContext(
  workContext: TaskWorkContext | null | undefined,
  contractId: string | null | undefined,
  origin?: {
    proposalId?: string | null;
    currentWorkContext?: TaskWorkContext | null;
  },
): TaskWorkContext | null {
  if (contractId) return "CLIENT_OPERATIONAL";
  if (origin?.proposalId && origin.currentWorkContext != null) {
    return origin.currentWorkContext;
  }
  return workContext ?? null;
}

/**
 * Decide se uma Task exige `clientId`. `false` sempre que o espaço não
 * ligou `requireClientForOperationalTasks` (hoje só `marketing` — nunca
 * `showClients` sozinho, ver `SpaceConfig`). Espera o `workContext` JÁ
 * resolvido via `resolveEffectiveWorkContext` (ou resolve por conta
 * própria, se só `workContext`/`contractId` crus forem passados — a
 * função é idempotente em relação a isso).
 */
export function requiresClientForTask(input: {
  space: SpaceId;
  workContext?: TaskWorkContext | null;
  contractId?: string | null;
}): boolean {
  const space = getSpace(input.space);
  if (!space.requireClientForOperationalTasks) return false;
  const effective = resolveEffectiveWorkContext(
    input.workContext,
    input.contractId,
  );
  return effective === "CLIENT_OPERATIONAL";
}
