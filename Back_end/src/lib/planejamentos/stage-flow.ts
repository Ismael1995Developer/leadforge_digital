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
  Prisma,
  ProjectPlanStageCode,
  ProjectPlanStageStatus,
  TaskStageOutcome,
  TaskStatus,
} from "@prisma/client";
import { ConflictError } from "@backend/lib/api-errors";
import { PROJECT_PLAN_STAGE_TEMPLATE, stageHasVerdict } from "./stages";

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
  /** Necessário para resolver cadeias de reteste (QA/Beta). */
  id?: string;
  title: string;
  status: TaskStatus;
  requiredForStageCompletion: boolean;
  /** Tarefa de chamado nunca bloqueia a etapa planejada. */
  ticketId: string | null;
  /** Veredito estruturado (Rodada 3) — só pesa em QA/Beta. */
  stageOutcome?: TaskStageOutcome | null;
  /** Tentativa que esta Task substitui (Rodada 4). */
  retestOfTaskId?: string | null;
}

/**
 * Campos que `stageGateBlockers` precisa para decidir — a MESMA seleção em
 * todo caminho que consulta o gate (avanço de etapa, revisão, aprovação,
 * resumo operacional), para nenhum decidir com menos informação que os
 * outros. Só tipos do Prisma aqui: este módulo continua sem I/O.
 */
export const STAGE_GATE_TASK_SELECT = {
  id: true,
  title: true,
  status: true,
  requiredForStageCompletion: true,
  ticketId: true,
  stageOutcome: true,
  retestOfTaskId: true,
  projectPlanStageId: true,
} satisfies Prisma.TaskSelect;

/** Ordem dos títulos do gate — a do board (posição, depois criação). */
export const STAGE_GATE_TASK_ORDER = [
  { position: "asc" },
  { createdAt: "asc" },
] satisfies Prisma.TaskOrderByWithRelationInput[];

/**
 * Por que a Task trava a etapa. `OPEN` é o único motivo fora de QA/Beta;
 * os demais só existem em etapa com veredito.
 */
export type StageGateBlockReason =
  | "OPEN"
  | "NO_RESULT"
  | "REJECTED"
  | "CHANGES_REQUESTED";

export type StageGateBlocker<T extends StageGateTask = StageGateTask> = T & {
  blockReason: StageGateBlockReason;
};

/** Obrigatória, planejada (sem chamado) e não cancelada: entra no gate. */
function countsForGate(t: StageGateTask): boolean {
  return (
    t.requiredForStageCompletion &&
    t.ticketId === null &&
    t.status !== "CANCELLED"
  );
}

/**
 * FUNÇÃO ÚNICA do gate de etapa — alimenta `completeProjectPlanStage`,
 * `maybeAdvanceProjectPlanToReview`, `approveProjectPlan` e o resumo
 * operacional (de onde a tela tira contagem e títulos). Nenhum desses
 * caminhos decide "pendente" por conta própria.
 *
 * `tasks`: as Tasks NÃO excluídas da etapa (a query pode já filtrar as
 * obrigatórias — as demais nunca pesam, nem como reteste). Cancelada nunca
 * bloqueia: foi tirada do escopo.
 *
 * Fora de QA/Beta (`stageCode` de outra etapa ou ausente), a regra é a de
 * sempre: bloqueia a obrigatória nem concluída nem cancelada.
 *
 * Em QA/Beta (Rodada 4), cada critério é uma CADEIA de tentativas ligadas
 * por `retestOfTaskId`, e só a PONTA vigente conta:
 * - uma tentativa com reteste vigente (obrigatório, não cancelado, na MESMA
 *   etapa) sai do gate — o reteste passa a representar o critério;
 * - cancelar/excluir o reteste reativa a tentativa anterior como blocker;
 * - a ponta libera o critério SÓ se estiver concluída + APPROVED; aberta,
 *   sem resultado, reprovada ou com ajustes, bloqueia. A mera existência de
 *   um reteste nunca libera nada.
 * Critérios independentes nunca se mascaram: cada Task só é substituída
 * pelo seu próprio reteste.
 */
export function stageGateBlockers<T extends StageGateTask>(
  tasks: readonly T[],
  doneStatuses: readonly TaskStatus[],
  stageCode?: ProjectPlanStageCode | null,
): StageGateBlocker<T>[] {
  const verdict = stageHasVerdict(stageCode);
  const superseded = new Set<string>();
  if (verdict) {
    for (const t of tasks) {
      if (countsForGate(t) && t.retestOfTaskId) {
        superseded.add(t.retestOfTaskId);
      }
    }
  }

  const blockers: StageGateBlocker<T>[] = [];
  for (const t of tasks) {
    if (!countsForGate(t)) continue;
    if (verdict && t.id && superseded.has(t.id)) continue;
    let reason: StageGateBlockReason | null = null;
    if (!doneStatuses.includes(t.status)) {
      reason = "OPEN";
    } else if (verdict) {
      if (!t.stageOutcome || t.stageOutcome === "PENDING") {
        reason = "NO_RESULT";
      } else if (t.stageOutcome === "REJECTED") {
        reason = "REJECTED";
      } else if (t.stageOutcome === "CHANGES_REQUESTED") {
        reason = "CHANGES_REQUESTED";
      }
    }
    if (reason) blockers.push({ ...t, blockReason: reason });
  }
  return blockers;
}

/**
 * Blockers de QA/Beta do projeto inteiro — o que impede o plano de entrar em
 * revisão (`maybeAdvanceProjectPlanToReview`) ou de ser aprovado
 * (`approveProjectPlan`). É `stageGateBlockers` aplicada etapa a etapa, só
 * nas etapas com veredito: nas demais, "tudo concluído" já é exigido pela
 * contagem de pendentes de sempre, que continua valendo sem mudança.
 */
export function planVerdictGateBlockers<
  T extends StageGateTask & { projectPlanStageId: string | null },
>(
  stages: readonly { id: string; code: ProjectPlanStageCode }[],
  tasks: readonly T[],
  doneStatuses: readonly TaskStatus[],
): StageGateBlocker<T>[] {
  return stages
    .filter((s) => stageHasVerdict(s.code))
    .flatMap((s) =>
      stageGateBlockers(
        tasks.filter((t) => t.projectPlanStageId === s.id),
        doneStatuses,
        s.code,
      ),
    );
}

/** Contagem por motivo — só preenchida em QA/Beta. */
export interface StageGateBreakdown {
  open: number;
  noResult: number;
  rejected: number;
  changesRequested: number;
}

export interface RemainingRequiredTasks {
  count: number;
  titles: string[];
  /** Etapa do gate (Rodada 4) — decide a mensagem de QA/Beta. */
  stageCode?: ProjectPlanStageCode | null;
  /** Detalhe por motivo (Rodada 4) — ausente fora de QA/Beta. */
  breakdown?: StageGateBreakdown;
}

/** Monta o payload do gate (contagem, até 10 títulos e detalhe por motivo)
 *  a partir do resultado de `stageGateBlockers`. */
export function summarizeStageGate(
  blockers: readonly StageGateBlocker[],
  stageCode?: ProjectPlanStageCode | null,
): RemainingRequiredTasks {
  const summary: RemainingRequiredTasks = {
    count: blockers.length,
    titles: blockers.slice(0, STAGE_GATE_TITLES_LIMIT).map((b) => b.title),
  };
  if (!stageHasVerdict(stageCode)) return summary;
  const breakdown: StageGateBreakdown = {
    open: 0,
    noResult: 0,
    rejected: 0,
    changesRequested: 0,
  };
  for (const b of blockers) {
    if (b.blockReason === "OPEN") breakdown.open += 1;
    else if (b.blockReason === "NO_RESULT") breakdown.noResult += 1;
    else if (b.blockReason === "REJECTED") breakdown.rejected += 1;
    else breakdown.changesRequested += 1;
  }
  return { ...summary, stageCode, breakdown };
}

/**
 * Linhas de detalhe do gate de QA/Beta ("2 pendentes", "1 reprovado"...).
 * Vazio fora de QA/Beta — lá a mensagem de contagem já diz tudo.
 */
export function stageGateBreakdownLines(
  remaining: RemainingRequiredTasks,
): string[] {
  const b = remaining.breakdown;
  if (!b) return [];
  const lines: string[] = [];
  const plural = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  if (b.open) lines.push(plural(b.open, "pendente", "pendentes"));
  if (b.noResult) {
    lines.push(plural(b.noResult, "sem resultado", "sem resultado"));
  }
  if (b.rejected) lines.push(plural(b.rejected, "reprovado", "reprovados"));
  if (b.changesRequested) {
    lines.push(
      plural(
        b.changesRequested,
        "com ajustes necessários",
        "com ajustes necessários",
      ),
    );
  }
  return lines;
}

/**
 * Avanço recusado pelo gate. É um 409 comum para quem só lê a mensagem, e
 * carrega o detalhe estruturado para a tela listar o que falta.
 */
export class StageGateBlockedError extends ConflictError {
  readonly code = "REQUIRED_TASKS_PENDING";
  constructor(readonly remainingRequiredTasks: RemainingRequiredTasks) {
    super(
      stageGateMessage(
        remainingRequiredTasks.count,
        remainingRequiredTasks.stageCode,
      ),
    );
    this.name = "StageGateBlockedError";
  }
}

/** Quantos títulos devolver para a tela — o total vem sempre em `count`. */
export const STAGE_GATE_TITLES_LIMIT = 10;

export function stageGateMessage(
  count: number,
  stageCode?: ProjectPlanStageCode | null,
): string {
  if (stageCode === "QA") {
    return "Há testes obrigatórios pendentes ou reprovados.";
  }
  if (stageCode === "BETA") {
    return "Há validações obrigatórias pendentes ou com ajustes solicitados.";
  }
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
 * "correção de garantia" algo que nem foi entregue ainda. Projeto cancelado
 * não aceita nenhum.
 */
export function projectAcceptsCorrectionTickets(input: {
  stages: readonly StageSnapshot[];
  warrantyDaysSnapshot: number | null;
  now: Date;
  cancelled?: boolean;
}): { eligible: boolean; reason: "BETA" | "WARRANTY" | null } {
  if (input.cancelled) return { eligible: false, reason: null };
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

// ---------------------------------------------------------------------------
// Cancelamento do projeto (decisão do proprietário, 2026-10-07)
// ---------------------------------------------------------------------------

export const PROJECT_CANCELLED_MESSAGE =
  "Projeto cancelado — reative o projeto para continuar.";

export type ProjectCancellationAction = "CANCEL" | "REACTIVATE" | "DELETE";

/**
 * Cancelar, reativar ou excluir é permitido AGORA? Devolve o motivo da recusa
 * ou `null`. Projeto concluído é histórico e não se cancela. Reativar e
 * excluir só existem para projeto cancelado: excluir sem cancelar antes
 * pularia o registro do motivo.
 */
export function projectCancellationError(
  action: ProjectCancellationAction,
  input: { cancelled: boolean; stages: readonly StageSnapshot[] },
): string | null {
  if (action === "CANCEL") {
    if (input.cancelled) return "Este projeto já está cancelado.";
    if (input.stages.length > 0 && input.stages.every(isClosed)) {
      return "Projeto concluído não pode ser cancelado.";
    }
    return null;
  }
  if (input.cancelled) return null;
  return action === "REACTIVATE"
    ? "Só um projeto cancelado pode ser reativado."
    : "Cancele o projeto antes de excluí-lo.";
}
