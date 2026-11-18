// @vitest-environment jsdom
/**
 * Cobre a "Integridade da Execução de Task" do lado do frontend: Salvar
 * nunca chama `timer.stop()` (bug corrigido — era chamado incondicionalmente
 * no onSubmit), "Concluir tarefa" = salvar + concluir (os campos editados
 * vão no MESMO PATCH da conclusão — nada se perde ao concluir sem salvar
 * antes), e uma tarefa já concluída no MyFamily fica travada pra edição.
 * `useTaskTimer` é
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

vi.mock("@backend/lib/tarefas/timer-context", () => ({
  useTaskTimer: () => useTaskTimerMock(),
  useTaskTimerActions: () => useTaskTimerMock(),
  useTimerSeconds: (taskId: string) => useTaskTimerMock().secondsOf(taskId),
}));

import { TarefaForm } from "./TarefaForm";
import type { KanbanColumn } from "@backend/lib/spaces/config";
import type { TaskDTO } from "@backend/lib/tarefas/types";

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

describe("TarefaForm — 'Concluir tarefa' (salvar + concluir num único PATCH)", () => {
  it("leva junto os campos editados sem 'Salvar alterações' antes — nada se perde", async () => {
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

    // Edita SEM salvar: concluída, a tarefa vira somente leitura (MyFamily) —
    // se Concluir não levasse as edições, o texto se perderia.
    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Título editado sem salvar" },
    });
    fireEvent.change(screen.getByLabelText("Descrição"), {
      target: { value: "Detalhes digitados antes de concluir" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const calls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        url === "/api/painel/tarefas/task-1" && init?.method === "PATCH",
    );
    // Uma única operação: status + campos no mesmo PATCH.
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]![1].body)).toMatchObject({
      status: "DONE",
      title: "Título editado sem salvar",
      description: "Detalhes digitados antes de concluir",
    });
  });

  it("campo inválido bloqueia a conclusão — nada é enviado e o erro aparece", async () => {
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
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Concluir tarefa" }),
      ).not.toBeDisabled(),
    );
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          url === "/api/painel/tarefas/task-1" && init?.method === "PATCH",
      ),
    ).toHaveLength(0);
    expect(onSuccess).not.toHaveBeenCalled();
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
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? {
            ok: false,
            status: 409,
            json: async () => ({
              error: "Tarefa concluída é somente leitura.",
            }),
          }
        : // Releitura após o 409: a tarefa está mesmo concluída.
          {
            ok: true,
            json: async () => ({ task: makeInitial({ status: "DONE" }) }),
          },
    );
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
    expect(onSuccess.mock.calls[0]![0].status).toBe("DONE");
    expect(
      screen.queryByText(/Tarefa concluída é somente leitura/i),
    ).not.toBeInTheDocument();
  });

  it("409 de outro motivo (tarefa NÃO concluída) mostra o erro e mantém o formulário com o texto", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? {
            ok: false,
            status: 409,
            json: async () => ({
              error: "Chamado ainda não liberado para execução.",
            }),
          }
        : { ok: true, json: async () => ({ task: makeInitial() }) },
    );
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

    fireEvent.change(screen.getByLabelText("Descrição"), {
      target: { value: "Texto que não pode sumir" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

    expect(
      await screen.findByText("Chamado ainda não liberado para execução."),
    ).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Descrição")).toHaveValue(
      "Texto que não pode sumir",
    );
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
