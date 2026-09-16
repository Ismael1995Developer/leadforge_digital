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
  TaskStatus,
} from "@prisma/client";
import { ConflictError } from "@/lib/api-errors";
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
// Retorno de etapa (Fase C2.2)
// ---------------------------------------------------------------------------

export type StageRevertError = "NO_STAGES" | "OUT_OF_ORDER" | "NO_PREVIOUS";

export interface StageRevertPlan {
  /** Etapa que volta a ficar em andamento (perde a data de conclusão). */
  reopenCode: ProjectPlanStageCode;
  /** Etapa atual que volta a pendente; `null` quando o projeto estava
   *  concluído (só a última etapa concluída é reaberta). */
  resetCode: ProjectPlanStageCode | null;
  /** O projeto estava concluído antes do retorno. */
  fromCompleted: boolean;
}

function isClosed(s: StageSnapshot): boolean {
  return s.status === "DONE" || s.status === "SKIPPED";
}

/**
 * Decide o retorno a partir da etapa que o usuário viu como ATUAL.
 *
 * Só volta UMA etapa: a imediatamente anterior na ordem do template. Projeto
 * concluído (todas fechadas) reabre a última etapa concluída — é o "desfazer"
 * de quem avançou a última etapa por engano. Pular para trás mais de uma
 * etapa não existe: cada retorno fica registrado, com justificativa.
 */
export function planStageRevert(
  stages: readonly StageSnapshot[],
  code: ProjectPlanStageCode,
):
  | { ok: true; plan: StageRevertPlan }
  | { ok: false; error: StageRevertError } {
  if (stages.length === 0) return { ok: false, error: "NO_STAGES" };
  const current = currentStage(stages);
  if (!current || current.code !== code) {
    return { ok: false, error: "OUT_OF_ORDER" };
  }
  const ordered = [...stages].sort(
    (a, b) => stagePosition(a.code) - stagePosition(b.code),
  );

  if (ordered.every(isClosed)) {
    const lastDone = [...ordered].reverse().find((s) => s.status === "DONE");
    if (!lastDone) return { ok: false, error: "NO_PREVIOUS" };
    return {
      ok: true,
      plan: { reopenCode: lastDone.code, resetCode: null, fromCompleted: true },
    };
  }

  const idx = ordered.findIndex((s) => s.code === current.code);
  const previous = idx > 0 ? ordered[idx - 1] : undefined;
  if (!previous) return { ok: false, error: "NO_PREVIOUS" };
  return {
    ok: true,
    plan: {
      reopenCode: previous.code,
      resetCode: current.code,
      fromCompleted: false,
    },
  };
}

export const STAGE_REVERT_MESSAGES: Record<StageRevertError, string> = {
  NO_STAGES: "Este projeto ainda não tem etapas. Inicialize as etapas padrão.",
  OUT_OF_ORDER:
    "A etapa atual mudou enquanto você olhava. Atualize a página e tente de novo.",
  NO_PREVIOUS: "Não há etapa anterior para voltar.",
};

/** Justificativa de retorno: obrigatória e com conteúdo de verdade. */
export const REVERT_REASON_MAX = 1000;

export function normalizeRevertReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed.length >= 3 ? trimmed.slice(0, REVERT_REASON_MAX) : null;
}

/**
 * O que os botões "Voltar" e "Próxima etapa" fariam AGORA — rótulos para a
 * tela, derivados das MESMAS funções que o servidor usa. Serve só para
 * exibir a pergunta de confirmação; quem decide de fato é o servidor.
 */
export interface StageMoves {
  current: { code: ProjectPlanStageCode; label: string } | null;
  advance: {
    fromCode: ProjectPlanStageCode;
    fromLabel: string;
    toCode: ProjectPlanStageCode | null;
    toLabel: string | null;
  } | null;
  revert: {
    /** Etapa que a tela manda como "atual" para o servidor. */
    stageCode: ProjectPlanStageCode;
    fromLabel: string | null;
    toCode: ProjectPlanStageCode;
    toLabel: string;
    warrantyWarning: boolean;
  } | null;
}

export function describeStageMoves(
  stages: readonly (Pick<StageSnapshot, "code" | "status"> & {
    label: string;
  })[],
): StageMoves {
  const snapshots: StageSnapshot[] = stages.map((s) => ({
    code: s.code,
    status: s.status,
    completedAt: null,
  }));
  const labelOf = (code: ProjectPlanStageCode) =>
    stages.find((s) => s.code === code)?.label ?? code;
  const current = currentStage(snapshots);
  if (!current) return { current: null, advance: null, revert: null };

  const forward = planStageTransition(snapshots, current.code);
  const back = planStageRevert(snapshots, current.code);
  return {
    current: { code: current.code, label: labelOf(current.code) },
    advance: forward.ok
      ? {
          fromCode: forward.plan.completeCode,
          fromLabel: labelOf(forward.plan.completeCode),
          toCode: forward.plan.startCode,
          toLabel: forward.plan.startCode
            ? labelOf(forward.plan.startCode)
            : null,
        }
      : null,
    revert: back.ok
      ? {
          stageCode: current.code,
          fromLabel: back.plan.fromCompleted ? null : labelOf(current.code),
          toCode: back.plan.reopenCode,
          toLabel: labelOf(back.plan.reopenCode),
          warrantyWarning:
            back.plan.reopenCode === "BETA" &&
            back.plan.resetCode === "WARRANTY",
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Gate da etapa (Fase C2.2)
// ---------------------------------------------------------------------------

export interface StageGateTask {
  title: string;
  status: TaskStatus;
  requiredForStageCompletion: boolean;
  /** Tarefa de chamado nunca bloqueia a etapa planejada. */
  ticketId: string | null;
}

/**
 * Tarefas que IMPEDEM concluir a etapa: planejadas (sem chamado), marcadas
 * como obrigatórias, nem concluídas nem canceladas. Cancelada não bloqueia:
 * foi tirada do escopo, não está "pendente". A query do repositório aplica
 * exatamente este filtro; esta função é a regra testável.
 */
export function stageGateBlockers(
  tasks: readonly StageGateTask[],
  doneStatuses: readonly TaskStatus[],
): StageGateTask[] {
  return tasks.filter(
    (t) =>
      t.requiredForStageCompletion &&
      t.ticketId === null &&
      !doneStatuses.includes(t.status) &&
      t.status !== "CANCELLED",
  );
}

export interface RemainingRequiredTasks {
  count: number;
  titles: string[];
}

/**
 * Avanço recusado pelo gate. É um 409 comum para quem só lê a mensagem, e
 * carrega o detalhe estruturado para a tela listar o que falta.
 */
export class StageGateBlockedError extends ConflictError {
  readonly code = "REQUIRED_TASKS_PENDING";
  constructor(readonly remainingRequiredTasks: RemainingRequiredTasks) {
    super(stageGateMessage(remainingRequiredTasks.count));
    this.name = "StageGateBlockedError";
  }
}

/** Quantos títulos devolver para a tela — o total vem sempre em `count`. */
export const STAGE_GATE_TITLES_LIMIT = 10;

export function stageGateMessage(count: number): string {
  return count === 1
    ? "Não é possível avançar: falta 1 tarefa obrigatória desta etapa."
    : `Não é possível avançar: faltam ${count} tarefas obrigatórias desta etapa.`;
}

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
