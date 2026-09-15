/**
 * Regras PURAS de transição de etapa do projeto (MyFamily Fase C).
 *
 * A ordem é a do template (`PROJECT_PLAN_STAGE_TEMPLATE`), não a de um enum
 * solto: quem decide "qual é a próxima" é a mesma lista que criou as etapas.
 * Sem isso, template e transição divergiriam na primeira mudança de ordem.
 *
 * Aqui não há Prisma nem I/O — o repositório orquestra (lock, leitura,
 * gravação) e estas funções decidem. É o mesmo desenho de `tickets/triage.ts`.
 */

import type {
  ProjectPlanStageCode,
  ProjectPlanStageStatus,
} from "@prisma/client";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "./stages";

/** Ordem canônica dos codes, derivada do próprio template. */
export const STAGE_ORDER: readonly ProjectPlanStageCode[] =
  PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code);

export function stagePosition(code: ProjectPlanStageCode): number {
  return STAGE_ORDER.indexOf(code);
}

export interface StageSnapshot {
  code: ProjectPlanStageCode;
  status: ProjectPlanStageStatus;
  completedAt: Date | null;
}

/**
 * Etapa ATUAL do projeto: a primeira que ainda não foi concluída nem
 * dispensada. Projeto com tudo concluído devolve a última — "está no fim",
 * não "não tem etapa".
 *
 * `null` só quando o projeto não tem etapa nenhuma (dado legado anterior à
 * Fase A, que nunca recebeu o template).
 */
export function currentStage(
  stages: readonly StageSnapshot[],
): StageSnapshot | null {
  if (stages.length === 0) return null;
  const ordered = [...stages].sort(
    (a, b) => stagePosition(a.code) - stagePosition(b.code),
  );
  return (
    ordered.find((s) => s.status !== "DONE" && s.status !== "SKIPPED") ??
    ordered[ordered.length - 1]
  );
}

export type StageTransitionError =
  | "STAGE_NOT_FOUND"
  | "ALREADY_DONE"
  | "OUT_OF_ORDER";

export interface StageTransitionPlan {
  /** Etapa que será marcada como concluída. */
  completeCode: ProjectPlanStageCode;
  /** Próxima etapa a iniciar; `null` quando a concluída era a última. */
  startCode: ProjectPlanStageCode | null;
  /** Verdadeiro quando a etapa concluída é o BETA — dispara a garantia. */
  startsWarranty: boolean;
}

/**
 * Decide o que acontece ao concluir `code`.
 *
 * Só a etapa ATUAL pode ser concluída. Pular etapa não é permitido por aqui:
 * quem quer saltar marca as intermediárias como `SKIPPED` explicitamente — um
 * "avançar" que atravessa QA em silêncio esconderia justamente a informação
 * que o relatório de etapas existe para mostrar.
 */
export function planStageTransition(
  stages: readonly StageSnapshot[],
  code: ProjectPlanStageCode,
):
  | { ok: true; plan: StageTransitionPlan }
  | { ok: false; error: StageTransitionError } {
  const target = stages.find((s) => s.code === code);
  if (!target) return { ok: false, error: "STAGE_NOT_FOUND" };
  if (target.status === "DONE") return { ok: false, error: "ALREADY_DONE" };

  const current = currentStage(stages);
  if (!current || current.code !== code) {
    return { ok: false, error: "OUT_OF_ORDER" };
  }

  const ordered = [...stages].sort(
    (a, b) => stagePosition(a.code) - stagePosition(b.code),
  );
  const idx = ordered.findIndex((s) => s.code === code);
  const next = ordered
    .slice(idx + 1)
    .find((s) => s.status !== "DONE" && s.status !== "SKIPPED");

  return {
    ok: true,
    plan: {
      completeCode: code,
      startCode: next?.code ?? null,
      startsWarranty: code === "BETA",
    },
  };
}

export const STAGE_TRANSITION_MESSAGES: Record<StageTransitionError, string> = {
  STAGE_NOT_FOUND: "Esta etapa não existe neste projeto.",
  ALREADY_DONE: "Esta etapa já foi concluída.",
  OUT_OF_ORDER:
    "Só a etapa atual pode ser concluída. Para saltar uma etapa, marque-a como dispensada primeiro.",
};

// ---------------------------------------------------------------------------
// Garantia
// ---------------------------------------------------------------------------

export interface WarrantyWindow {
  startAt: Date;
  endAt: Date;
  /** Dias restantes (0 quando já venceu). */
  daysRemaining: number;
  active: boolean;
}

/**
 * Janela de garantia a partir da conclusão do Beta + os dias CONGELADOS no
 * projeto. `null` quando o Beta não terminou ou o snapshot não existe — e
 * nesse caso o projeto simplesmente não está em garantia, nunca "em garantia
 * com prazo indefinido".
 *
 * Deliberadamente NÃO cai no valor atual de `PricingSettings`: um projeto que
 * já iniciou a garantia não pode ter o prazo remexido por uma configuração
 * mudada depois.
 */
export function warrantyWindow(input: {
  betaCompletedAt: Date | null;
  warrantyDaysSnapshot: number | null;
  now: Date;
}): WarrantyWindow | null {
  if (!input.betaCompletedAt || input.warrantyDaysSnapshot == null) return null;
  const startAt = input.betaCompletedAt;
  const endAt = new Date(
    startAt.getTime() + input.warrantyDaysSnapshot * 24 * 3600_000,
  );
  const msLeft = endAt.getTime() - input.now.getTime();
  return {
    startAt,
    endAt,
    daysRemaining: msLeft <= 0 ? 0 : Math.ceil(msLeft / (24 * 3600_000)),
    active: msLeft > 0,
  };
}

/**
 * O projeto aceita um chamado como possível CORREÇÃO?
 *
 * Só em duas situações: o Beta está em andamento, ou a garantia ainda vale.
 * Fora disso o trabalho é novo e segue o fluxo faturável normal — oferecer o
 * projeto em BACKLOG/PLANNING/DEVELOPMENT/QA convidaria a carimbar como
 * "correção de garantia" algo que nem foi entregue ainda.
 */
export function projectAcceptsCorrectionTickets(input: {
  stages: readonly StageSnapshot[];
  warrantyDaysSnapshot: number | null;
  now: Date;
}): { eligible: boolean; reason: "BETA" | "WARRANTY" | null } {
  const current = currentStage(input.stages);
  if (current?.code === "BETA" && current.status !== "SKIPPED") {
    return { eligible: true, reason: "BETA" };
  }

  const beta = input.stages.find((s) => s.code === "BETA");
  const window = warrantyWindow({
    betaCompletedAt: beta?.completedAt ?? null,
    warrantyDaysSnapshot: input.warrantyDaysSnapshot,
    now: input.now,
  });
  if (window?.active) return { eligible: true, reason: "WARRANTY" };

  return { eligible: false, reason: null };
}
