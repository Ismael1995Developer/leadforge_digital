// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TarefaForm } from "./TarefaForm";
import type { TaskDTO } from "@backend/lib/tarefas/types";

vi.mock("@backend/lib/tarefas/timer-context", () => {
  const timer = {
    isRunning: () => false,
    executorOf: () => null,
    totalOf: () => undefined,
    start: vi.fn(),
    stop: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
  };
  return {
    useTaskTimer: () => timer,
    useTaskTimerActions: () => timer,
    useTimerSeconds: () => 0,
  };
});

const STATUS_OPTIONS = [
  { status: "TODO", label: "A fazer" },
  { status: "DONE", label: "Concluído" },
] as const;

function makeInitial(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "task-ticket-1",
    tenantId: "leadforge",
    space: "myfamily",
    title: "Tarefa do chamado",
    description: null,
    clientId: null,
    status: "TODO",
    priority: "MEDIUM",
    dueDate: null,
    nextAction: null,
    nextActionAt: null,
    checklist: [],
    tags: [],
    estimatedMinutes: null,
    trackedSeconds: 0,
    isCritical: false,
    position: 0,
    assigneeId: null,
    teamRoleId: null,
    dependsOnId: null,
    slaHours: null,
    approvalType: "NONE",
    contractId: null,
    proposalId: null,
    dealId: null,
    ticketId: "tkt_1",
    type: "TASK",
    contactId: null,
    outcome: null,
    completionReport: null,
    followUpResult: null,
    recurrence: null,
    recurrenceBaseDate: null,
    remindBeforeMinutes: null,
    createdById: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    completedAt: null,
    startedAt: null,
    category: null,
    departamento: null,
    projectName: null,
    projectPlanId: null,
    projectPlanStageId: null,
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

function chamadoComEstimativa(estimatedMinutes: number | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).startsWith("/api/painel/tickets/tkt_1")
          ? {
              ticket: {
                id: "tkt_1",
                code: "MF-0001",
                subject: "Ajuste no relatório",
                description: "Detalhes",
                attachments: [],
                estimatedMinutes,
              },
            }
          : {},
    })),
  );
}

function renderForm(initial: TaskDTO) {
  render(
    <TarefaForm
      initial={initial}
      statusOptions={[...STATUS_OPTIONS]}
      showClients={false}
      showAssignee={false}
      space="myfamily"
      doneStatuses={["DONE"]}
      onSuccess={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TarefaForm — estimativa da triagem do chamado", () => {
  it("mostra a estimativa da triagem no controle de tempo da tarefa vinculada", async () => {
    chamadoComEstimativa(150);
    renderForm(makeInitial());

    expect(
      await screen.findByText("Estimativa da triagem do chamado:", {
        exact: false,
      }),
    ).toBeVisible();
    expect(screen.getByText("2h 30min")).toBeVisible();
    // A estimativa da tarefa continua dela: nada é copiado para os campos.
    expect(screen.getByPlaceholderText("0")).toHaveValue(null);
  });

  it("avisa quando o chamado ainda não foi estimado na triagem", async () => {
    chamadoComEstimativa(null);
    renderForm(makeInitial());

    expect(
      await screen.findByText("O chamado ainda não tem estimativa da triagem."),
    ).toBeVisible();
  });

  it("tarefa sem chamado não mostra a linha nem busca chamado", () => {
    chamadoComEstimativa(150);
    renderForm(makeInitial({ ticketId: null }));

    expect(
      screen.queryByText("Estimativa da triagem do chamado:", { exact: false }),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/painel/tickets/"),
    );
  });
});
