/**
 * Convergência desejado × aplicado de UM provider para UM cliente (PR 5A) —
 * regras PURAS, sem banco. Generaliza `bolten-acoes/status.ts` (que continua
 * valendo para o Bolten) com PROVISION, CANCEL e capabilities por provider.
 *
 *  - **desejado**: o que o ciclo de vida quer (`desiredProviderState`);
 *  - **aplicado**: a última operação APPLIED do vínculo atual (ou a premissa);
 *  - **pendente**: a operação aberta do cliente neste provider (no máximo uma).
 *
 * INVARIANTE (restabelecida a cada sync bem-sucedida): desejado ≠ aplicado ⇔
 * existe exatamente UMA operação PENDING, e é a que leva ao estado desejado.
 * Pendência que ficou velha é cancelada pelo SISTEMA; a operação contrária
 * não nasce "por reflexo" — só se ainda houver divergência.
 *
 * Regras do proprietário (2026-10-15):
 *  - AWAITING_PAYMENT e READ_ONLY mantêm o provider como está: não criam
 *    conta nova (sem pagamento) e não religam conta desligada;
 *  - CANCELLED sem a capability CANCEL cai em `cancelFallback` (SUSPEND);
 *  - capability ausente → nenhuma operação (`unsupported`), nunca erro.
 */

import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { executionFor } from "./registry";
import type {
  ProviderDefinition,
  ProviderDesiredState,
  ProviderExecution,
  ProviderExternalState,
  ProviderOperationCancelReason,
  ProviderOperationKind,
} from "./types";

/** Estado aplicado a partir do vínculo e da última operação confirmada. */
export function appliedProviderState(input: {
  def: Pick<ProviderDefinition, "boundBaseline">;
  /** Existe vínculo vivo (`ClientIntegration` com id externo)? */
  bound: boolean;
  lastApplied: ProviderOperationKind | null;
}): ProviderExternalState {
  if (!input.bound) return "ABSENT";
  switch (input.lastApplied) {
    case null:
      return input.def.boundBaseline;
    case "PROVISION":
    case "REACTIVATE":
      return "ON";
    case "SUSPEND":
      return "OFF";
    case "CANCEL":
      return "TERMINATED";
  }
}

/** O que o ciclo de vida quer do provider neste estado. */
export function desiredProviderState(input: {
  def: Pick<ProviderDefinition, "capabilities" | "cancelFallback">;
  lifecycle: CustomerLifecycleState | null;
}): ProviderDesiredState {
  switch (input.lifecycle) {
    case null:
      return null;
    case "TRIAL":
    case "ACTIVE":
    case "GRACE_PERIOD":
      return "ON";
    case "AWAITING_PAYMENT":
    case "READ_ONLY":
      return "KEEP";
    case "SUSPENDED":
      return "OFF";
    case "CANCELLED":
      if (input.def.capabilities.CANCEL) return "TERMINATED";
      return input.def.cancelFallback === "SUSPEND" ? "OFF" : "KEEP";
  }
}

/**
 * A operação que leva o provider de `applied` a `desired`; `null` se já está
 * lá (ou se o ciclo não pede mudança). `mayProvision` = o provider é
 * "querido" (entitlement ativo ou add-on da compra): só ele libera criar conta.
 */
export function operationToReach(input: {
  desired: Exclude<ProviderDesiredState, null>;
  applied: ProviderExternalState;
  mayProvision: boolean;
}): ProviderOperationKind | null {
  const { desired, applied } = input;
  switch (desired) {
    case "KEEP":
      return null;
    case "ON":
      if (applied === "ON") return null;
      if (applied === "OFF") return "REACTIVATE";
      return input.mayProvision ? "PROVISION" : null;
    case "OFF":
      return applied === "ON" ? "SUSPEND" : null;
    case "TERMINATED":
      return applied === "ON" || applied === "OFF" ? "CANCEL" : null;
  }
}

export interface ProviderBindingRef {
  /** Id da conta/projeto no provider (`ClientIntegration.externalId`). */
  externalRef: string;
}

export interface ProviderPendingRef {
  kind: ProviderOperationKind;
  /** Nulo em PROVISION (a conta ainda não existe). */
  externalRef: string | null;
}

export interface ProviderOperationDecision {
  /** Cancelar a pendência atual (sempre sistêmico). */
  cancel: ProviderOperationCancelReason | null;
  /** Abrir esta operação AGORA. */
  create: ProviderOperationKind | null;
  /** Quem executa a operação a criar (congelado na linha). */
  execution: ProviderExecution | null;
  /** Havia o que fazer, mas o provider não tem a capability. */
  unsupported: ProviderOperationKind | null;
}

/** Decide o que fazer com a fila de UM cliente em UM provider. */
export function decideProviderOperation(input: {
  def: ProviderDefinition;
  lifecycle: CustomerLifecycleState | null;
  /** Vínculo vivo AGORA; `null` = sem conta no provider. */
  binding: ProviderBindingRef | null;
  /** Última operação aplicada do vínculo atual. */
  lastApplied: ProviderOperationKind | null;
  pending: ProviderPendingRef | null;
  /** Provider "querido": entitlement ativo ou add-on da compra/teste. */
  wanted: boolean;
}): ProviderOperationDecision {
  let pending = input.pending;
  let cancel: ProviderOperationCancelReason | null = null;
  const none = (): ProviderOperationDecision => ({
    cancel,
    create: null,
    execution: null,
    unsupported: null,
  });

  const applied = appliedProviderState({
    def: input.def,
    bound: input.binding !== null,
    lastApplied: input.lastApplied,
  });

  // A pendência é de outra "forma" do vínculo: nunca pode ser aplicada.
  if (pending) {
    if (pending.kind === "PROVISION") {
      // PROVISION só faz sentido sem conta ativa: ausente, ou encerrada por um
      // CANCEL aplicado (a conta segue vinculada, mas morta — reprovisionar).
      if (applied !== "ABSENT" && applied !== "TERMINATED") {
        cancel = "SYSTEM_STALE";
        pending = null;
      }
    } else if (!input.binding) {
      cancel = "LINK_REMOVED";
      pending = null;
    } else if (pending.externalRef !== input.binding.externalRef) {
      cancel = "BINDING_CHANGED";
      pending = null;
    }
  }

  const desired = desiredProviderState({
    def: input.def,
    lifecycle: input.lifecycle,
  });
  if (desired === null) {
    return {
      ...none(),
      cancel: cancel ?? (pending ? "SYSTEM_STALE" : null),
    };
  }

  const needed = operationToReach({
    desired,
    applied,
    mayProvision: input.wanted,
  });

  if (pending && pending.kind !== needed) {
    cancel = "SYSTEM_STALE";
    pending = null;
  }
  if (!needed || pending) return none();

  const execution = executionFor(input.def, needed);
  if (!execution) {
    return { cancel, create: null, execution: null, unsupported: needed };
  }
  return { cancel, create: needed, execution, unsupported: null };
}

// ---------------------------------------------------------------------------
// Períodos desligados (insumo do custo por provider — 5B.2)
// ---------------------------------------------------------------------------

export interface AppliedProviderOperation {
  /** Chave do vínculo (id externo da conta). */
  externalRef: string;
  kind: ProviderOperationKind;
  appliedAt: Date;
}

export interface ProviderOffPeriod {
  externalRef: string;
  offFrom: Date;
  /** `null` = segue desligado. */
  offUntil: Date | null;
}

/**
 * Períodos em que cada conta esteve desligada: SUSPEND/CANCEL abrem,
 * REACTIVATE/PROVISION fecham. Desativação repetida ou reativação sem
 * desativação antes não inventam período.
 */
export function buildProviderOffPeriods(
  applied: readonly AppliedProviderOperation[],
): ProviderOffPeriod[] {
  const sorted = [...applied].sort(
    (a, b) => a.appliedAt.getTime() - b.appliedAt.getTime(),
  );
  const open = new Map<string, ProviderOffPeriod>();
  const periods: ProviderOffPeriod[] = [];
  for (const row of sorted) {
    const current = open.get(row.externalRef);
    if (row.kind === "SUSPEND" || row.kind === "CANCEL") {
      if (current) continue;
      const period: ProviderOffPeriod = {
        externalRef: row.externalRef,
        offFrom: row.appliedAt,
        offUntil: null,
      };
      open.set(row.externalRef, period);
      periods.push(period);
    } else if (current) {
      current.offUntil = row.appliedAt;
      open.delete(row.externalRef);
    }
  }
  return periods;
}
