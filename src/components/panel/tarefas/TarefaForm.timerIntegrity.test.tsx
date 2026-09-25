// @vitest-environment jsdom
/**
 * Cobre a "Integridade da Execução de Task" do lado do frontend: Salvar
 * nunca chama `timer.stop()` (bug corrigido — era chamado incondicionalmente
 * no onSubmit), "Concluir tarefa" é uma ação explícita e separada de
 * "Salvar" (dispara só `{status}`, nunca os campos editados), e uma tarefa
 * já concluída no MyFamily fica travada pra edição. `useTaskTimer` é
 * mockado diretamente — os outros testes de TarefaForm (dateShortcuts/
 * recurrence) rodam sem Provider, então `isRunning` sempre devolve `false`
 * ali; aqui precisamos simular um cronômetro REALMENTE ativo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";

const stopMock = vi.fn().mockResolvedValue(undefined);
const useTaskTimerMock = vi.fn();

vi.mock("@/lib/tarefas/timer-context", () => ({
  useTaskTimer: () => useTaskTimerMock(),
}));

import { TarefaForm } from "./TarefaForm";
import type { KanbanColumn } from "@/lib/spaces/config";
import type { TaskDTO } from "@/lib/tarefas/types";

let fetchMock: ReturnType<typeof vi.fn>;

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "TODO", label: "A Fazer" },
  { status: "IN_PROGRESS", label: "Em Andamento" },
  { status: "DONE", label: "Concluído" },
];

function makeInitial(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "task-1",
    tenantId: "leadforge",
    space: "myfamily",
    title: "Tarefa existente",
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
    ticketId: null,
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

beforeEach(() => {
  stopMock.mockClear();
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ task: makeInitial({ title: "Título editado" }) }),
  });
  vi.stubGlobal("fetch", fetchMock);
  // Cronômetro ATIVO por padrão nesta suíte — cada teste que precisar de
  // "sem timer" sobrescreve com isRunning: () => false.
  useTaskTimerMock.mockReturnValue({
    timers: [],
    isRunning: () => true,
    executorOf: () => "HUMAN",
    secondsOf: () => 42,
    totalOf: () => undefined,
    start: vi.fn(),
    startSolo: vi.fn(),
    stop: stopMock,
    stopAll: vi.fn(),
    schedule: null,
    offReason: null,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TarefaForm — Salvar != Parar cronômetro (bug corrigido)", () => {
  it("A. cronômetro ativo → editar título → Salvar → timer.stop NUNCA é chamado", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Título editado" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(stopMock).not.toHaveBeenCalled();
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas/task-1",
    );
    expect(JSON.parse(call![1].body).title).toBe("Título editado");
  });
});

describe("TarefaForm — 'Concluir tarefa' (ação explícita, distinta de Salvar)", () => {
  it("dispara PATCH só com {status: DONE} — nunca os campos editados no formulário", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    // Edita o título SEM salvar — Concluir não deve levar essa edição junto.
    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Rascunho não salvo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas/task-1",
    );
    expect(JSON.parse(call![1].body)).toEqual({ status: "DONE" });
  });

  it("com cronômetro ativo → sincroniza o widget local via timer.stop (backend já fechou a sessão de verdade)", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(stopMock).toHaveBeenCalledWith("task-1");
  });

  it("sem cronômetro ativo → conclui normalmente, sem chamar timer.stop", async () => {
    useTaskTimerMock.mockReturnValue({
      timers: [],
      isRunning: () => false,
      executorOf: () => null,
      secondsOf: () => 0,
      totalOf: () => undefined,
      start: vi.fn(),
      startSolo: vi.fn(),
      stop: stopMock,
      stopAll: vi.fn(),
      schedule: null,
      offReason: null,
    });
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(stopMock).not.toHaveBeenCalled();
  });

  it("409 (já concluída — duplo clique/retry) é tratado como sucesso, sem erro assustador", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "Tarefa concluída é somente leitura." }),
    });
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(
      screen.queryByText(/Tarefa concluída é somente leitura/i),
    ).not.toBeInTheDocument();
  });
});

describe("TarefaForm — Task concluída (MyFamily) é somente leitura", () => {
  it("trava o formulário: sem botão Salvar/Concluir, campos desabilitados, aviso visível", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          status: "DONE",
          completedAt: "2026-01-01T00:00:00.000Z",
        })}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="myfamily"
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText(/Tarefa concluída/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Salvar alterações" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Concluir tarefa" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
    expect(screen.getByLabelText("Título *")).toBeDisabled();
  });

  it("em OUTRO Space (marketing), tarefa concluída continua editável normalmente — trava é exclusiva do MyFamily", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          space: "marketing",
          status: "DONE",
          completedAt: "2026-01-01T00:00:00.000Z",
        })}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Tarefa concluída/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Título *")).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Salvar alterações" }),
    ).toBeInTheDocument();
  });
});
