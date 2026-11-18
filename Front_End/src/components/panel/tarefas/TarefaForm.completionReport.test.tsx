// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      task: makeInitial({
        status: "DONE",
        completionReport: "Feito no teste.",
        completedAt: "2026-09-25T12:00:00.000Z",
      }),
    }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TarefaForm — parecer da execução (Ticket)", () => {
  it("abre modal ao concluir Task com ticketId e envia o parecer", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={[...STATUS_OPTIONS]}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        doneStatuses={["DONE"]}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    // Edita sem salvar: o parecer e a edição vão juntos na conclusão.
    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Tarefa do chamado (revisada)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));
    expect(
      await screen.findByRole("button", {
        name: "Concluir e registrar parecer",
      }),
    ).toBeVisible();

    fireEvent.change(
      screen.getByPlaceholderText(/Descreva de forma objetiva/i),
      { target: { value: "Correção aplicada e validada." } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Concluir e registrar parecer" }),
    );

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (c) => c[1]?.method === "PATCH" && c[1]?.body,
        ),
      ).toBe(true),
    );
    const patches = fetchMock.mock.calls.filter(
      (c) => c[1]?.method === "PATCH",
    );
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0]![1].body))).toMatchObject({
      status: "DONE",
      completionReport: "Correção aplicada e validada.",
      title: "Tarefa do chamado (revisada)",
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it("mostra parecer somente leitura após concluída", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          status: "DONE",
          completionReport: "Trabalho já registrado.",
          completedAt: "2026-09-25T12:00:00.000Z",
          assigneeName: "Ana",
        })}
        statusOptions={[...STATUS_OPTIONS]}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        doneStatuses={["DONE"]}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Parecer da execução")).toBeVisible();
    expect(screen.getByText("Trabalho já registrado.")).toBeVisible();
    expect(screen.getByText(/Responsável: Ana/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Concluir tarefa" }),
    ).not.toBeInTheDocument();
  });
});
