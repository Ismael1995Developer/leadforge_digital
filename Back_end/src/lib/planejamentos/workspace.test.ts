/**
 * Regras puras da área Projetos: filtro por etapa (sempre por code), status
 * geral, horas por etapa e o aviso de horas complementares.
 */

import { describe, expect, it } from "vitest";
import type { ProjectPlanStageCode } from "@prisma/client";
import { betaReserveBalance } from "@backend/lib/tickets/project-link";
import type { StageSnapshot } from "./stage-flow";
import {
  complementaryHoursView,
  countByStageFilter,
  matchesStageFilter,
  planKanbanMove,
  projectOverallStatus,
  projectExecutedSeconds,
  projectPlannedHours,
  stageBaselineMinutes,
  stageExecutedSeconds,
  type StageWorkloadDTO,
} from "./workspace";

const ORDER: ProjectPlanStageCode[] = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
];

const NOW = new Date("2026-09-15T12:00:00.000Z");
const DAY = 24 * 3600_000;

/** Etapas com as anteriores a `current` concluídas. */
function stagesAt(
  current: ProjectPlanStageCode | "ALL_DONE",
  betaCompletedAt: Date | null = null,
): StageSnapshot[] {
  const idx = current === "ALL_DONE" ? ORDER.length : ORDER.indexOf(current);
  return ORDER.map((code, i) => ({
    code,
    status: i < idx ? "DONE" : i === idx ? "IN_PROGRESS" : "PENDING",
    completedAt:
      i < idx ? (code === "BETA" ? (betaCompletedAt ?? NOW) : NOW) : null,
  }));
}

describe("status geral do projeto", () => {
  it("todas as etapas concluídas: COMPLETED", () => {
    expect(
      projectOverallStatus({
        stages: stagesAt("ALL_DONE"),
        warrantyDaysSnapshot: 30,
        now: NOW,
      }),
    ).toBe("COMPLETED");
  });

  it("garantia dentro da janela: IN_WARRANTY", () => {
    expect(
      projectOverallStatus({
        stages: stagesAt("WARRANTY", new Date(NOW.getTime() - 5 * DAY)),
        warrantyDaysSnapshot: 30,
        now: NOW,
      }),
    ).toBe("IN_WARRANTY");
  });

  it("janela vencida com a etapa ainda aberta: WARRANTY_ENDED", () => {
    expect(
      projectOverallStatus({
        stages: stagesAt("WARRANTY", new Date(NOW.getTime() - 40 * DAY)),
        warrantyDaysSnapshot: 30,
        now: NOW,
      }),
    ).toBe("WARRANTY_ENDED");
  });

  it("qualquer etapa antes da garantia: IN_PROGRESS", () => {
    for (const code of ["BACKLOG", "DEVELOPMENT", "BETA"] as const) {
      expect(
        projectOverallStatus({
          stages: stagesAt(code),
          warrantyDaysSnapshot: null,
          now: NOW,
        }),
      ).toBe("IN_PROGRESS");
    }
  });

  it("cancelado vence qualquer etapa, inclusive garantia e concluído", () => {
    for (const s of [
      stagesAt("BETA"),
      stagesAt("WARRANTY", new Date(NOW.getTime() - 5 * DAY)),
      stagesAt("ALL_DONE"),
    ]) {
      expect(
        projectOverallStatus({
          stages: s,
          warrantyDaysSnapshot: 30,
          now: NOW,
          cancelled: true,
        }),
      ).toBe("CANCELLED");
    }
  });
});

describe("filtro por etapa — por code, nunca por rótulo", () => {
  const at = (code: ProjectPlanStageCode) => ({
    currentStageCode: code,
    overallStatus: "IN_PROGRESS" as const,
  });

  it("cada filtro casa com a etapa atual correspondente", () => {
    expect(matchesStageFilter("DEVELOPMENT", at("DEVELOPMENT"))).toBe(true);
    expect(matchesStageFilter("QA", at("QA"))).toBe(true);
    expect(matchesStageFilter("BETA", at("BETA"))).toBe(true);
    expect(matchesStageFilter("WARRANTY", at("WARRANTY"))).toBe(true);
    expect(matchesStageFilter("BETA", at("QA"))).toBe(false);
  });

  it("'Planejamento' inclui o BACKLOG — projeto recém-criado começa ali", () => {
    expect(matchesStageFilter("PLANNING", at("BACKLOG"))).toBe(true);
    expect(matchesStageFilter("PLANNING", at("PLANNING"))).toBe(true);
  });

  it("projeto concluído só aparece em 'Concluídos'", () => {
    const done = {
      currentStageCode: "CLOSING" as const,
      overallStatus: "COMPLETED" as const,
    };
    expect(matchesStageFilter("COMPLETED", done)).toBe(true);
    expect(matchesStageFilter("WARRANTY", done)).toBe(false);
    expect(matchesStageFilter("ALL", done)).toBe(true);
  });

  it("contagem por filtro sai da mesma lista", () => {
    const counts = countByStageFilter([
      at("BACKLOG"),
      at("BETA"),
      at("BETA"),
      { currentStageCode: "CLOSING", overallStatus: "COMPLETED" },
    ]);
    expect(counts).toMatchObject({
      ALL: 4,
      PLANNING: 1,
      BETA: 2,
      COMPLETED: 1,
      QA: 0,
    });
  });

  it("cancelado só aparece em 'Cancelados' — fora de 'Todos' e das etapas", () => {
    const cancelled = {
      currentStageCode: "BETA" as const,
      overallStatus: "CANCELLED" as const,
    };
    expect(matchesStageFilter("CANCELLED", cancelled)).toBe(true);
    expect(matchesStageFilter("ALL", cancelled)).toBe(false);
    expect(matchesStageFilter("BETA", cancelled)).toBe(false);
    expect(matchesStageFilter("CANCELLED", at("BETA"))).toBe(false);
    expect(countByStageFilter([at("BETA"), cancelled])).toMatchObject({
      ALL: 1,
      BETA: 1,
      CANCELLED: 1,
    });
  });
});

function stage(overrides: Partial<StageWorkloadDTO>): StageWorkloadDTO {
  return {
    id: "s",
    code: "DEVELOPMENT",
    label: "Desenvolvimento",
    status: "PENDING",
    startedAt: null,
    completedAt: null,
    estimatedMinutes: null,
    plannedTaskCount: 0,
    doneTaskCount: 0,
    plannedTaskEstimatedMinutes: 0,
    plannedTaskTrackedSeconds: 0,
    requiredTaskCount: 0,
    requiredDoneCount: 0,
    requiredOpenCount: 0,
    ...overrides,
  };
}

describe("horas por etapa", () => {
  it("estimativa própria da etapa vence a soma das tarefas", () => {
    expect(
      stageBaselineMinutes(
        stage({
          code: "PLANNING",
          estimatedMinutes: 180,
          plannedTaskEstimatedMinutes: 90,
        }),
      ),
    ).toBe(180);
    expect(
      stageBaselineMinutes(stage({ plannedTaskEstimatedMinutes: 90 })),
    ).toBe(90);
  });

  it("no BETA, o consumo da reserva entra no executado da etapa", () => {
    const beta = stage({ code: "BETA", plannedTaskTrackedSeconds: 600 });
    expect(stageExecutedSeconds(beta, 4800)).toBe(5400);
    // Em outra etapa, horas de bug nunca somam.
    expect(stageExecutedSeconds(stage({ code: "QA" }), 4800)).toBe(0);
  });

  it("total planejado soma etapas + tarefas sem etapa", () => {
    const totals = projectPlannedHours({
      stages: [
        stage({ code: "PLANNING", estimatedMinutes: 120 }),
        stage({
          code: "DEVELOPMENT",
          plannedTaskEstimatedMinutes: 600,
          plannedTaskTrackedSeconds: 3600,
        }),
        stage({ code: "BETA", estimatedMinutes: 180 }),
      ],
      unstaged: {
        plannedTaskCount: 1,
        doneTaskCount: 0,
        plannedTaskEstimatedMinutes: 60,
        plannedTaskTrackedSeconds: 1800,
      },
      betaBugTrackedSeconds: 4800,
    });
    expect(totals.estimatedMinutes).toBe(120 + 600 + 180 + 60);
    expect(totals.executedSeconds).toBe(3600 + 4800 + 1800);
  });
});

describe("aviso de horas complementares", () => {
  it("sem bug marcado e sem estouro: nenhum aviso", () => {
    const v = complementaryHoursView({
      reserve: betaReserveBalance({
        reserveMinutes: 180,
        bugTrackedSeconds: 80 * 60,
      }),
      flaggedTickets: [],
    });
    expect(v.required).toBe(false);
    expect(v.reserveRemainingMinutes).toBe(100);
  });

  it("bug marcado: estimativa adicional e excedente sobre o que resta", () => {
    // Reserva 3h, 2h30 consumidas → sobram 30min. Bug estimado em 2h sem
    // execução ainda → faltam 1h30.
    const v = complementaryHoursView({
      reserve: betaReserveBalance({
        reserveMinutes: 180,
        bugTrackedSeconds: 150 * 60,
      }),
      flaggedTickets: [{ estimatedMinutes: 120, trackedSeconds: 0 }],
    });
    expect(v).toMatchObject({
      required: true,
      flaggedTicketCount: 1,
      reserveRemainingMinutes: 30,
      additionalEstimateMinutes: 120,
      excessMinutes: 90,
    });
  });

  it("reserva já estourada na execução também avisa, com o estouro no excedente", () => {
    const v = complementaryHoursView({
      reserve: betaReserveBalance({
        reserveMinutes: 60,
        bugTrackedSeconds: 150 * 60,
      }),
      flaggedTickets: [],
    });
    expect(v.required).toBe(true);
    expect(v.reserveRemainingMinutes).toBe(0);
    expect(v.excessMinutes).toBe(90);
  });

  it("horas já executadas do bug marcado saem da estimativa adicional", () => {
    const v = complementaryHoursView({
      reserve: betaReserveBalance({
        reserveMinutes: 180,
        bugTrackedSeconds: 0,
      }),
      flaggedTickets: [{ estimatedMinutes: 240, trackedSeconds: 60 * 60 }],
    });
    expect(v.additionalEstimateMinutes).toBe(180);
    expect(v.excessMinutes).toBe(0);
  });
});

describe("total executado — cada lançamento conta uma vez", () => {
  const H = 3600;
  // Exemplo do C2.1: planejamento 2h, desenvolvimento 10h, QA 2h, bug do
  // Beta 1h, melhoria do Beta 2h.
  const stages = [
    stage({ code: "PLANNING", plannedTaskTrackedSeconds: 2 * H }),
    stage({ code: "DEVELOPMENT", plannedTaskTrackedSeconds: 10 * H }),
    stage({ code: "QA", plannedTaskTrackedSeconds: 2 * H }),
    stage({ code: "BETA", estimatedMinutes: 180 }),
  ];
  const unstaged = {
    plannedTaskCount: 0,
    doneTaskCount: 0,
    plannedTaskEstimatedMinutes: 0,
    plannedTaskTrackedSeconds: 0,
  };
  const betaBugSeconds = 1 * H;
  const improvementSeconds = 2 * H;

  it("total = 15h: planejado + bug do Beta, uma vez; melhoria fora", () => {
    const { executedSeconds } = projectPlannedHours({
      stages,
      unstaged,
      betaBugTrackedSeconds: betaBugSeconds,
    });
    expect(executedSeconds).toBe(15 * H);
  });

  it("NÃO é 16h: a linha Beta e a ocorrência 'Bugs Beta' são a mesma hora", () => {
    const linhaBeta = stageExecutedSeconds(stages[3], betaBugSeconds);
    const ocorrenciaBugsBeta = betaBugSeconds;
    // As duas visões mostram 1h…
    expect(linhaBeta).toBe(1 * H);
    expect(ocorrenciaBugsBeta).toBe(1 * H);
    // …mas somar as visões duplicaria. O total soma fontes.
    const somaIngenua =
      stages.reduce(
        (sum, s) => sum + stageExecutedSeconds(s, betaBugSeconds),
        0,
      ) + ocorrenciaBugsBeta;
    expect(somaIngenua).toBe(16 * H);
    expect(
      projectPlannedHours({
        stages,
        unstaged,
        betaBugTrackedSeconds: betaBugSeconds,
      }).executedSeconds,
    ).not.toBe(somaIngenua);
  });

  it("função central soma fontes, e melhoria não é fonte do total", () => {
    expect(
      projectExecutedSeconds({
        plannedTaskSeconds: 14 * H,
        betaBugSeconds: 1 * H,
      }),
    ).toBe(15 * H);
    // A melhoria existe como hora real, mas não compõe o total do projeto.
    expect(improvementSeconds).toBe(2 * H);
  });

  it("tarefas sem etapa entram uma vez no total", () => {
    const { executedSeconds } = projectPlannedHours({
      stages,
      unstaged: {
        ...unstaged,
        plannedTaskCount: 1,
        plannedTaskTrackedSeconds: H,
      },
      betaBugTrackedSeconds: betaBugSeconds,
    });
    expect(executedSeconds).toBe(16 * H);
  });
});

describe("planKanbanMove (Kanban C2.2)", () => {
  it("vizinho à frente avança; vizinho atrás volta", () => {
    expect(planKanbanMove("PLANNING", "DEVELOPMENT")).toEqual({
      kind: "FORWARD",
    });
    expect(planKanbanMove("QA", "DEVELOPMENT")).toEqual({ kind: "BACKWARD" });
  });

  it("pular etapa, mesma coluna e projeto sem etapas são recusados", () => {
    expect(planKanbanMove("BACKLOG", "QA")).toMatchObject({ kind: "INVALID" });
    expect(planKanbanMove("BETA", "BACKLOG")).toMatchObject({
      kind: "INVALID",
    });
    expect(planKanbanMove("QA", "QA")).toMatchObject({ kind: "INVALID" });
    expect(planKanbanMove(null, "BACKLOG")).toMatchObject({
      kind: "INVALID",
      reason: expect.stringContaining("inicialize") as unknown as string,
    });
  });
});
