/**
 * Fábricas de DTO para os testes de componente da área Projetos. Só dados:
 * nenhum número aqui é "calculado" — os componentes exibem o que recebem.
 */

import type {
  ProjectCardDTO,
  ProjectWorkspaceDetailDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";

const CODES = [
  ["BACKLOG", "Backlog / Levantamento"],
  ["PLANNING", "Planejamento técnico"],
  ["DEVELOPMENT", "Desenvolvimento"],
  ["QA", "Testes internos / QA"],
  ["BETA", "Beta / Homologação"],
  ["WARRANTY", "Garantia"],
  ["CLOSING", "Encerramento"],
] as const;

/** Etapas com as anteriores a `current` concluídas. */
export function makeStages(
  current: (typeof CODES)[number][0] = "BETA",
): StageWorkloadDTO[] {
  const idx = CODES.findIndex(([c]) => c === current);
  return CODES.map(([code, label], i) => ({
    id: `stage-${code}`,
    code,
    label,
    status: i < idx ? "DONE" : i === idx ? "IN_PROGRESS" : "PENDING",
    startedAt: i <= idx ? "2026-09-01T12:00:00.000Z" : null,
    completedAt: i < idx ? "2026-09-10T12:00:00.000Z" : null,
    estimatedMinutes: code === "PLANNING" ? 180 : code === "BETA" ? 180 : null,
    plannedTaskCount: 0,
    doneTaskCount: 0,
    plannedTaskEstimatedMinutes: 0,
    plannedTaskTrackedSeconds: 0,
    requiredTaskCount: 0,
    requiredDoneCount: 0,
    requiredOpenCount: 0,
  }));
}

export function makeCard(
  overrides: Partial<ProjectCardDTO> = {},
): ProjectCardDTO {
  return {
    id: "plan-1",
    name: "Integração B2B/B2C",
    objective: "Integrar estoque",
    client: null,
    origin: "MANUAL",
    planStatus: "IN_PROGRESS",
    complexity: "MEDIUM",
    startDate: "2026-09-01",
    endDate: "2026-12-01",
    overdue: false,
    overallStatus: "IN_PROGRESS",
    cancellation: null,
    currentStage: {
      code: "BETA",
      label: "Beta / Homologação",
      status: "IN_PROGRESS",
      number: 5,
    },
    stageCount: 7,
    stageGate: { requiredTotal: 0, requiredDone: 0, requiredOpen: 0 },
    progress: {
      plannedTaskCount: 10,
      doneTaskCount: 8,
      progressPercent: 80,
      estimatedMinutes: 600,
      trackedSeconds: 30000,
    },
    hours: { estimatedMinutes: 42 * 60, executedSeconds: 31 * 3600 },
    tickets: {
      total: 5,
      betaBugs: 2,
      betaImprovements: 1,
      warrantyBugs: 0,
      warrantyImprovements: 0,
      betaBugTrackedSeconds: 80 * 60,
      complementaryHoursRequired: 0,
    },
    betaReserve: {
      reserveMinutes: 180,
      usedMinutes: 80,
      remainingMinutes: 100,
      overflowMinutes: 0,
      exhausted: false,
    },
    warranty: {
      startAt: null,
      endAt: null,
      daysRemaining: null,
      status: "NOT_STARTED",
    },
    ...overrides,
  };
}

export function makeDetail(
  overrides: Partial<ProjectWorkspaceDetailDTO> = {},
): ProjectWorkspaceDetailDTO {
  return {
    project: makeCard(),
    originTicket: null,
    ticketPortal: { visible: false, acceptsCorrectionNow: true },
    stages: makeStages("BETA"),
    unstaged: {
      plannedTaskCount: 0,
      doneTaskCount: 0,
      plannedTaskEstimatedMinutes: 0,
      plannedTaskTrackedSeconds: 0,
    },
    occurrenceHours: {
      betaBugSeconds: 80 * 60,
      improvementSeconds: 2 * 3600,
      warrantyBugSeconds: 0,
      warrantyTicketSeconds: 0,
    },
    complementaryHours: {
      required: false,
      flaggedTicketCount: 0,
      reserveRemainingMinutes: 100,
      additionalEstimateMinutes: 0,
      excessMinutes: 0,
    },
    tasks: [],
    tickets: [],
    meetings: [],
    transitions: [],
    lifecycle: null,
    ...overrides,
  };
}
