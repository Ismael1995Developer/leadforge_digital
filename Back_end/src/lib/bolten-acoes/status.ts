/**
 * Convergência das ações manuais na Bolten (PR 4B.1) — regras PURAS.
 *
 * A Bolten não tem API para ativar/desativar projeto. A LeadForge não executa
 * nada: registra o que o operador precisa fazer na Área do Parceiro e, depois,
 * quando ele fez. Este arquivo só DECIDE; quem grava é `repository.ts`.
 *
 * Três estados entram na decisão:
 *
 * - **desejado**: o que o ciclo de vida do cliente quer do projeto agora.
 *   SUSPENSO e CANCELADO → desligado (`OFF`); todo estado com acesso → ligado
 *   (`ON`); fora do ciclo → sem opinião (`null`);
 * - **aplicado**: como o projeto está de fato na Bolten, segundo a ÚLTIMA ação
 *   confirmada (`APPLIED`) daquele projeto. Sem nenhuma confirmada, a premissa
 *   é `ON` — ver `BASELINE_EXTERNAL_STATE`;
 * - **pendente**: a ação aberta do cliente, se houver (no máximo uma).
 *
 * INVARIANTE (o que `decideBoltenAction` restabelece a cada reconciliação):
 *
 *     desejado ≠ aplicado  ⇔  existe exatamente UMA ação PENDING, e é a que
 *                              leva o projeto ao estado desejado.
 *
 * Vale depois de toda sincronização BEM-SUCEDIDA. Se a sync falhar por erro
 * interno, o ciclo de vida segue sem ela (savepoint), o erro fica registrado e
 * a invariante volta a valer na próxima reconciliação que conseguir rodar —
 * garantia eventual, não instantânea. O que nunca acontece é a divergência
 * ficar sem ação "para sempre": não existe "cancelar e esquecer"; uma ação
 * pendente que suma por qualquer motivo é recriada enquanto a divergência
 * durar. E uma ação que deixou de fazer sentido é cancelada pelo SISTEMA, nunca
 * aplicada depois.
 *
 * A ação é executada no PROJETO, e um projeto pode mudar de cliente: além de
 * uma PENDING por cliente, há no máximo uma PENDING por projeto. A pendência
 * que o dono anterior deixou é cancelada por quem recebe o projeto
 * (`staleForeignPendingReason`), antes de qualquer ação nova.
 */

import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";

export type BoltenExternalState = "ON" | "OFF";

export type BoltenProjectActionKind =
  | "DEACTIVATE_PROJECT"
  | "REACTIVATE_PROJECT";

export type BoltenActionCancelReason =
  | "SYSTEM_STALE"
  | "LINK_REMOVED"
  | "PROJECT_CHANGED";

/**
 * Premissa para um projeto SEM nenhuma ação confirmada: está ligado.
 *
 * Não dá para ler isso na Bolten (a API de projetos devolve só id, nome e data
 * de criação). `ON` é a premissa que não gera pedido destrutivo errado: o pior
 * caso é pedir a desativação de um projeto que o operador já desativou à mão,
 * e ele resolve confirmando com a data em que fez. A premissa inversa (`OFF`)
 * pediria a REATIVAÇÃO de todo cliente ativo já no primeiro dia.
 *
 * Como é premissa e não fato, a criação automática só liga por flag
 * (`flag.ts`), depois de o operador conferir a prévia (`rollout.ts`).
 */
export const BASELINE_EXTERNAL_STATE: BoltenExternalState = "ON";

/** Estados do ciclo em que o cliente NÃO deve ter o projeto ligado. */
const OFF_STATES: ReadonlySet<CustomerLifecycleState> = new Set([
  "SUSPENDED",
  "CANCELLED",
]);

/** O que o ciclo de vida quer do projeto. `null` = cliente fora do ciclo. */
export function desiredExternalState(
  lifecycle: CustomerLifecycleState | null,
): BoltenExternalState | null {
  if (lifecycle === null) return null;
  return OFF_STATES.has(lifecycle) ? "OFF" : "ON";
}

/** Como o projeto está, pela última ação confirmada dele (ou a premissa). */
export function appliedExternalState(
  lastApplied: BoltenProjectActionKind | null,
): BoltenExternalState {
  if (lastApplied === null) return BASELINE_EXTERNAL_STATE;
  return lastApplied === "DEACTIVATE_PROJECT" ? "OFF" : "ON";
}

/** A ação que leva o projeto de `applied` a `desired`; `null` se já está lá. */
export function actionToReach(
  desired: BoltenExternalState,
  applied: BoltenExternalState,
): BoltenProjectActionKind | null {
  if (desired === applied) return null;
  return desired === "OFF" ? "DEACTIVATE_PROJECT" : "REACTIVATE_PROJECT";
}

export interface BoltenLinkRef {
  integrationId: string;
  externalProjectId: string;
}

export interface BoltenPendingRef {
  action: BoltenProjectActionKind;
  externalProjectId: string;
}

export interface BoltenActionDecision {
  /** Cancelar a ação pendente atual (sempre sistêmico). */
  cancel: BoltenActionCancelReason | null;
  /** Abrir esta ação para o projeto vinculado AGORA. */
  create: BoltenProjectActionKind | null;
}

/**
 * Decide o que fazer com a fila de UM cliente.
 *
 * `lastApplied` é a última ação confirmada do projeto vinculado AGORA
 * (`link.externalProjectId`) — não do cliente: trocar de projeto recomeça da
 * premissa, e um projeto que volta ao mesmo cliente retoma o próprio histórico.
 */
export function decideBoltenAction(input: {
  desired: BoltenExternalState | null;
  link: BoltenLinkRef | null;
  lastApplied: BoltenProjectActionKind | null;
  pending: BoltenPendingRef | null;
}): BoltenActionDecision {
  let pending = input.pending;
  let cancel: BoltenActionCancelReason | null = null;

  // Sem projeto vinculado não há o que ligar nem desligar.
  if (!input.link) {
    return { cancel: pending ? "LINK_REMOVED" : null, create: null };
  }

  // A pendência é de OUTRO projeto: nunca pode ser aplicada no atual.
  if (pending && pending.externalProjectId !== input.link.externalProjectId) {
    cancel = "PROJECT_CHANGED";
    pending = null;
  }

  // Cliente fora do ciclo: ninguém está pedindo nada ao projeto.
  if (input.desired === null) {
    return {
      cancel: cancel ?? (pending ? "SYSTEM_STALE" : null),
      create: null,
    };
  }

  const needed = actionToReach(
    input.desired,
    appliedExternalState(input.lastApplied),
  );

  // A pendência aponta para onde o ciclo já não quer ir (ou para onde o
  // projeto já está): velha. Cancela — e NÃO cria a contrária por reflexo:
  // só nasce ação nova se ainda houver divergência a fechar.
  if (pending && pending.action !== needed) {
    cancel = "SYSTEM_STALE";
    pending = null;
  }

  return { cancel, create: needed && !pending ? needed : null };
}

/**
 * Por que cancelar a pendência que OUTRO cliente deixou para um projeto que
 * agora é deste. Do ponto de vista do dono anterior: ele ficou sem projeto
 * nenhum (`LINK_REMOVED`) ou passou a apontar para outro (`PROJECT_CHANGED`).
 */
export function staleForeignPendingReason(
  formerOwnerStillLinked: boolean,
): BoltenActionCancelReason {
  return formerOwnerStillLinked ? "PROJECT_CHANGED" : "LINK_REMOVED";
}

// ---------------------------------------------------------------------------
// Leitura histórica para o 4D.2 (custo real): quando o projeto esteve desligado
// ---------------------------------------------------------------------------

export interface AppliedBoltenAction {
  externalProjectId: string;
  action: BoltenProjectActionKind;
  /** Quando o operador fez de fato na Bolten. */
  appliedAt: Date;
}

export interface BoltenOffPeriod {
  externalProjectId: string;
  /** `appliedAt` da desativação — início do período desligado. */
  offFrom: Date;
  /** `appliedAt` da reativação seguinte; `null` = segue desligado. */
  offUntil: Date | null;
}

/**
 * Períodos em que cada projeto esteve DESLIGADO, a partir das ações
 * confirmadas: de cada `DEACTIVATE.appliedAt` até o `REACTIVATE.appliedAt`
 * seguinte do MESMO projeto. Reativação sem desativação antes (ou desativação
 * repetida) não abre nem fecha nada — a função não inventa período.
 */
export function buildBoltenOffPeriods(
  applied: readonly AppliedBoltenAction[],
): BoltenOffPeriod[] {
  const sorted = [...applied].sort(
    (a, b) => a.appliedAt.getTime() - b.appliedAt.getTime(),
  );
  const open = new Map<string, BoltenOffPeriod>();
  const periods: BoltenOffPeriod[] = [];
  for (const row of sorted) {
    const current = open.get(row.externalProjectId);
    if (row.action === "DEACTIVATE_PROJECT") {
      if (current) continue;
      const period: BoltenOffPeriod = {
        externalProjectId: row.externalProjectId,
        offFrom: row.appliedAt,
        offUntil: null,
      };
      open.set(row.externalProjectId, period);
      periods.push(period);
    } else if (current) {
      current.offUntil = row.appliedAt;
      open.delete(row.externalProjectId);
    }
  }
  return periods;
}
