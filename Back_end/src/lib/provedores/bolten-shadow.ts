/**
 * Modo SHADOW do Bolten (5B.1.2): a fila legada continua mandando e gravando;
 * o planner genérico só DECIDE — nada é gravado — e as duas decisões são
 * comparadas. SOMENTE LEITURA (o log técnico é o único efeito).
 *
 * A comparação é sobre o MESMO estado: o da fila legada (vínculo, última ação
 * aplicada do projeto e pendência), traduzido para o vocabulário genérico —
 * exatamente o que o planner veria depois de uma cópia em dia. À parte, o
 * plano real sobre a fila genérica mostra se a cópia está atrasada
 * (`copyLag`), o que não é divergência de regra.
 *
 * Divergência CONHECIDA e aprovada (decisão do proprietário): em
 * AWAITING_PAYMENT / READ_ONLY com o projeto DESLIGADO, a legada religa e o
 * framework MANTÉM OFF até o pagamento. Não é bug: é classificada como
 * `KNOWN_KEEP_OFF`. Qualquer outra diferença é `UNEXPLAINED` e bloqueia o
 * cutover (ver o checkpoint em docs/architecture/provedores.md).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logInfo, logWarn } from "@backend/lib/observability/logger";
import { planBoltenAction } from "@backend/lib/bolten-acoes/repository";
import type {
  BoltenActionDecision,
  BoltenProjectActionKind,
} from "@backend/lib/bolten-acoes/status";
import {
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { isSpaceId } from "@backend/lib/spaces/config";
import {
  boltenCancelReasonToProvider,
  boltenKindToProvider,
} from "./bolten-legado";
import { loadWantedProviderKeys } from "./client-providers";
import { BOLTEN_PROVIDER_DEFINITION } from "./registry";
import { planProviderOperation } from "./repository";
import { decideProviderOperation } from "./status";
import type {
  ProviderOperationCancelReason,
  ProviderOperationKind,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export type ShadowClassification = "MATCH" | "KNOWN_KEEP_OFF" | "UNEXPLAINED";

export interface ShadowDecision {
  cancel: ProviderOperationCancelReason | null;
  create: ProviderOperationKind | null;
}

export interface BoltenShadowComparison {
  clientId: string;
  dealId: string | null;
  lifecycle: CustomerLifecycleState | null;
  /** O projeto está desligado (última ação aplicada = desativar). */
  appliedOff: boolean;
  legacy: ShadowDecision;
  framework: ShadowDecision;
  classification: ShadowClassification;
  /** O plano sobre a fila genérica difere do simulado: falta rodar a cópia. */
  copyLag: boolean;
}

const KEEP_STATES: ReadonlySet<CustomerLifecycleState> = new Set([
  "AWAITING_PAYMENT",
  "READ_ONLY",
]);

function legacyToShadow(decision: BoltenActionDecision): ShadowDecision {
  return {
    cancel: boltenCancelReasonToProvider(decision.cancel),
    create: decision.create ? boltenKindToProvider(decision.create) : null,
  };
}

/** Classificação PURA de uma comparação (o que é bug e o que foi decidido). */
export function classifyBoltenShadow(input: {
  lifecycle: CustomerLifecycleState | null;
  appliedOff: boolean;
  /** Pendência legada atual (antes da decisão). */
  legacyPending: BoltenProjectActionKind | null;
  legacy: ShadowDecision;
  framework: ShadowDecision;
}): ShadowClassification {
  const same =
    input.legacy.cancel === input.framework.cancel &&
    input.legacy.create === input.framework.create;
  if (same) return "MATCH";
  // Decisão 1: aguardando pagamento / somente leitura com projeto OFF — a
  // legada religa (cria ou mantém a reativação); o framework mantém OFF.
  const legacyTurnsOn =
    input.legacy.create === "REACTIVATE" ||
    (input.legacyPending === "REACTIVATE_PROJECT" &&
      input.legacy.cancel === null);
  if (
    input.lifecycle !== null &&
    KEEP_STATES.has(input.lifecycle) &&
    input.appliedOff &&
    legacyTurnsOn &&
    input.framework.create === null
  ) {
    return "KNOWN_KEEP_OFF";
  }
  return "UNEXPLAINED";
}

/**
 * Compara as decisões para UM cliente (somente leitura). `lifecycle` são os
 * FATOS já relidos por quem chama (`loadLifecycleFacts`).
 */
export async function compareBoltenDecisions(
  db: Db,
  scope: { tenantId: string; space: string; clientId: string },
  input: { dealId: string | null; lifecycle: CustomerLifecycleState | null },
): Promise<BoltenShadowComparison> {
  const def = BOLTEN_PROVIDER_DEFINITION;
  const legacyPlan = await planBoltenAction(db, scope, input.lifecycle);
  const wanted = (await loadWantedProviderKeys(db, scope, input.dealId)).has(
    def.key,
  );
  const lastApplied = legacyPlan.lastApplied
    ? boltenKindToProvider(legacyPlan.lastApplied)
    : null;
  const simulated = decideProviderOperation({
    def,
    lifecycle: input.lifecycle,
    binding: legacyPlan.link
      ? { externalRef: legacyPlan.link.externalProjectId }
      : null,
    lastApplied,
    pending: legacyPlan.pending
      ? {
          kind: boltenKindToProvider(legacyPlan.pending.action),
          externalRef: legacyPlan.pending.externalProjectId,
        }
      : null,
    wanted,
  });
  const framework: ShadowDecision = {
    cancel: simulated.cancel,
    create: simulated.create,
  };
  const legacy = legacyToShadow(legacyPlan.decision);

  // O plano REAL sobre a fila genérica (cópias): se diferir do simulado, a
  // cópia está atrasada — informação para o operador, não divergência.
  const real = await planProviderOperation(
    db,
    { ...scope, platform: "BOLTEN" },
    { def, lifecycleState: input.lifecycle, wanted },
  );
  const copyLag =
    real.decision.cancel !== simulated.cancel ||
    real.decision.create !== simulated.create;

  const appliedOff = legacyPlan.lastApplied === "DEACTIVATE_PROJECT";
  return {
    clientId: scope.clientId,
    dealId: input.dealId,
    lifecycle: input.lifecycle,
    appliedOff,
    legacy,
    framework,
    classification: classifyBoltenShadow({
      lifecycle: input.lifecycle,
      appliedOff,
      legacyPending: legacyPlan.pending?.action ?? null,
      legacy,
      framework,
    }),
    copyLag,
  };
}

/**
 * Gancho do planner (após o commit do reconcile): compara e registra. A
 * divergência SEM explicação vai para o log técnico persistido (WARN); a
 * conhecida e o atraso de cópia ficam só no console/arquivo (INFO) — o
 * reconcile roda de hora em hora e não pode encher o banco de log esperado.
 */
export async function shadowBoltenClient(input: {
  tenantId: string;
  space: string;
  clientId: string;
  dealId: string | null;
  lifecycle: CustomerLifecycleState | null;
}): Promise<BoltenShadowComparison> {
  const comparison = await compareBoltenDecisions(
    prisma,
    { tenantId: input.tenantId, space: input.space, clientId: input.clientId },
    { dealId: input.dealId, lifecycle: input.lifecycle },
  );
  if (comparison.classification !== "MATCH" || comparison.copyLag) {
    const log = comparison.classification === "UNEXPLAINED" ? logWarn : logInfo;
    await log({
      scope: "provedores",
      action: "bolten-shadow",
      message:
        comparison.classification === "UNEXPLAINED"
          ? `Shadow Bolten: decisão do framework diverge da fila legada sem explicação (cliente ${input.clientId}).`
          : comparison.classification === "KNOWN_KEEP_OFF"
            ? `Shadow Bolten: divergência conhecida — o framework mantém o projeto OFF até o pagamento (cliente ${input.clientId}).`
            : `Shadow Bolten: a cópia da fila legada está atrasada para o cliente ${input.clientId}.`,
      tenantId: input.tenantId,
      space: input.space,
      metadata: {
        platform: "BOLTEN",
        clientId: input.clientId,
        dealId: input.dealId,
        lifecycle: input.lifecycle,
        appliedOff: comparison.appliedOff,
        legacy: { ...comparison.legacy },
        framework: { ...comparison.framework },
        classification: comparison.classification,
        copyLag: comparison.copyLag,
      },
    }).catch(() => undefined);
  }
  return comparison;
}

export interface BoltenShadowReport {
  evaluatedAt: string;
  clients: number;
  match: number;
  knownKeepOff: number;
  unexplained: number;
  copyLag: number;
  /** Só o que não é MATCH (ou tem cópia atrasada); ids internos, sem nomes. */
  items: BoltenShadowComparison[];
}

/**
 * Relatório de shadow do espaço inteiro (script/checkpoint antes do cutover).
 * SOMENTE LEITURA: os fatos de cada cliente vêm de `loadLifecycleFacts`.
 */
export async function buildBoltenShadowReport(
  scope: { tenantId: string; space: string },
  now: Date = new Date(),
): Promise<BoltenShadowReport> {
  const report: BoltenShadowReport = {
    evaluatedAt: now.toISOString(),
    clients: 0,
    match: 0,
    knownKeepOff: 0,
    unexplained: 0,
    copyLag: 0,
    items: [],
  };
  if (!isSpaceId(scope.space)) return report;
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return report;
  const ctx: LifecycleContext = {
    tenantId: scope.tenantId,
    space: scope.space,
    now,
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const evaluated = new Set<string>();
  for (const deal of await lifecycleDealsByClient(scope.space, pipeline)) {
    evaluated.add(deal.clientId);
    const facts = await loadLifecycleFacts(prisma, ctx, deal.dealId);
    add(
      report,
      await compareBoltenDecisions(
        prisma,
        { ...scope, clientId: deal.clientId },
        { dealId: deal.dealId, lifecycle: facts?.derived ?? null },
      ),
    );
  }
  // Clientes com fila Bolten que SAÍRAM do ciclo: os dois lados cancelam.
  const outside = await prisma.boltenProjectAction.findMany({
    where: {
      ...scope,
      status: "PENDING",
      clientId: { notIn: [...evaluated] },
    },
    distinct: ["clientId"],
    select: { clientId: true },
  });
  for (const { clientId } of outside) {
    add(
      report,
      await compareBoltenDecisions(
        prisma,
        { ...scope, clientId },
        { dealId: null, lifecycle: null },
      ),
    );
  }
  return report;
}

function add(report: BoltenShadowReport, item: BoltenShadowComparison): void {
  report.clients += 1;
  if (item.classification === "MATCH") report.match += 1;
  if (item.classification === "KNOWN_KEEP_OFF") report.knownKeepOff += 1;
  if (item.classification === "UNEXPLAINED") report.unexplained += 1;
  if (item.copyLag) report.copyLag += 1;
  if (item.classification !== "MATCH" || item.copyLag) report.items.push(item);
}
