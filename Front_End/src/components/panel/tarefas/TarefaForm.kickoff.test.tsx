// @vitest-environment jsdom
/**
 * "Iniciar Kickoff" (PR11) — botão que só aparece na Task de agendamento
 * criada por `ensureKickoffTask` (`type: "MEETING"` + `clientId` +
 * origem estruturada `contractId`/`proposalId`), nunca por título. Ao
 * clicar, abre o MESMO `StartMeetingModal` do módulo de Reuniões (pré-
 * preenchido com `templateRef: "cliente"`, título e contexto vindos da
 * própria Task) e, ao suceder o início da Meeting, conclui a Task no
 * mesmo gesto — sem desfazer a Meeting se a conclusão falhar.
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
    space: "marketing",
    title: "Agendar Kickoff — Acme Ltda",
    description: null,
    clientId: "client-1",
    clientName: "Acme Ltda",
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
    contractId: "contract-1",
    proposalId: null,
    dealId: "deal-1",
    dealTitle: "Negócio Acme",
    ticketId: null,
    type: "MEETING",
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
    meetingId: null,
    ...overrides,
  } as TaskDTO;
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

const TEMPLATES_RESPONSE = {
  templates: [
    {
      ref: "cliente",
      name: "Reunião com Cliente / Kickoff",
      questions: [],
      defaultItems: [],
      builtin: true,
    },
  ],
};

const FULL_MEETING = {
  id: "meeting-1",
  title: "Kickoff — Acme Ltda",
  templateRef: "cliente",
  taskId: "anchor-task-1",
  status: "IN_PROGRESS",
};

function defaultFetchImpl(url: string) {
  if (url === "/api/painel/reunioes/templates") {
    return jsonResponse(TEMPLATES_RESPONSE);
  }
  if (url === "/api/painel/reunioes") {
    return jsonResponse({ meeting: { id: "meeting-1" } });
  }
  if (url === "/api/painel/reunioes/meeting-1") {
    return jsonResponse({ meeting: FULL_MEETING });
  }
  if (url === "/api/painel/tarefas/task-1") {
    return jsonResponse({ task: makeInitial({ status: "DONE" }) });
  }
  return jsonResponse({});
}

beforeEach(() => {
  fetchMock = vi
    .fn()
    .mockImplementation(async (url: string) => defaultFetchImpl(url));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TarefaForm — botão 'Iniciar Kickoff' (PR11)", () => {
  it("aparece na Task MEETING com clientId + contractId (origem estruturada), não concluída", () => {
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Iniciar Kickoff" }),
    ).toBeInTheDocument();
  });

  it("NUNCA aparece numa Task MEETING manual sem contractId/proposalId (idempotência é por origem, nunca por título)", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          contractId: null,
          proposalId: null,
          dealId: null,
        })}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Iniciar Kickoff" }),
    ).not.toBeInTheDocument();
  });

  it("não aparece numa Task de tipo TASK (só type MEETING) mesmo com clientId+contractId", () => {
    render(
      <TarefaForm
        initial={makeInitial({ type: "TASK" })}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Iniciar Kickoff" }),
    ).not.toBeInTheDocument();
  });

  it("não aparece numa Task de Kickoff já concluída", () => {
    render(
      <TarefaForm
        initial={makeInitial({ status: "DONE" })}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Iniciar Kickoff" }),
    ).not.toBeInTheDocument();
  });

  it("clique abre o StartMeetingModal pré-preenchido (templateRef cliente, título 'Kickoff — Cliente' — nunca o título da Task — e cliente/negócio da própria Task)", async () => {
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Iniciar Kickoff" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Iniciar reunião" }),
      ).toBeInTheDocument(),
    );
    // Título da Task de agendamento ("Agendar Kickoff — Acme Ltda") continua
    // só no formulário de fundo; o título da Meeting (correção pós-#294,
    // item 15) é derivado de clientName, nunca o título bruto da Task.
    expect(
      screen.getAllByDisplayValue("Agendar Kickoff — Acme Ltda"),
    ).toHaveLength(1);
    expect(screen.getByDisplayValue("Kickoff — Acme Ltda")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Acme Ltda")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Negócio Acme")).toBeInTheDocument();
  });

  it("ao iniciar a Meeting com sucesso, conclui a Task no mesmo gesto (PATCH status=DONE), fecha o formulário E abre a MeetingRoom (correção pós-#294, item 14)", async () => {
    const onSuccess = vi.fn();
    const onKickoffMeetingStarted = vi.fn();
    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={onSuccess}
        onCancel={vi.fn()}
        onKickoffMeetingStarted={onKickoffMeetingStarted}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Iniciar Kickoff" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Iniciar reunião" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Iniciar reunião" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const meetingCall = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/reunioes",
    );
    expect(meetingCall).toBeDefined();
    const conclusionCall = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas/task-1",
    );
    expect(conclusionCall).toBeDefined();
    expect(JSON.parse(conclusionCall![1].body)).toEqual({ status: "DONE" });
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ status: "DONE" }),
    );

    // Independente do onSuccess já ter fechado o formulário, a sala da
    // Meeting é aberta via callback do componente pai (item 14) — nunca
    // dependeria de estado local que teria sido desmontado junto.
    await waitFor(() =>
      expect(onKickoffMeetingStarted).toHaveBeenCalledWith(
        expect.objectContaining({ id: "meeting-1", templateRef: "cliente" }),
        expect.objectContaining({ ref: "cliente" }),
      ),
    );
  });

  it("Meeting inicia mas a conclusão automática falha: mostra o aviso exato, nunca desfaz a Meeting, ABRE a MeetingRoom mesmo assim, trava novos cliques", async () => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === "/api/painel/tarefas/task-1") {
        return jsonResponse({ error: "falha simulada" }, false, 500);
      }
      return defaultFetchImpl(url);
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    const onKickoffMeetingStarted = vi.fn();

    render(
      <TarefaForm
        initial={makeInitial()}
        statusOptions={STATUS_OPTIONS}
        doneStatuses={["DONE"]}
        space="marketing"
        showClients
        onSuccess={onSuccess}
        onCancel={vi.fn()}
        onKickoffMeetingStarted={onKickoffMeetingStarted}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Iniciar Kickoff" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Iniciar reunião" }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Iniciar reunião" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "Kickoff iniciado, mas a tarefa de agendamento não foi concluída automaticamente.",
        ),
      ).toBeInTheDocument(),
    );
    // Nunca desfaz/reverte a Meeting nem fecha o formulário via onSuccess.
    expect(onSuccess).not.toHaveBeenCalled();
    // Item 14 — a sala abre INDEPENDENTE da conclusão da Task ter falhado.
    expect(onKickoffMeetingStarted).toHaveBeenCalledWith(
      expect.objectContaining({ id: "meeting-1" }),
      expect.anything(),
    );
    // O botão "Iniciar Kickoff" fica desabilitado pelo resto da sessão —
    // nunca tenta iniciar uma segunda Meeting pra mesma Task.
    expect(
      screen.getByRole("button", { name: "Iniciar Kickoff" }),
    ).toBeDisabled();
    // Conclusão manual continua disponível.
    expect(
      screen.getByRole("button", { name: "Concluir tarefa" }),
    ).toBeInTheDocument();

    // Nenhum segundo start: o botão travado não reabre o modal nem chama a
    // rota de criação de Meeting de novo.
    const meetingPostCallsBefore = fetchMock.mock.calls.filter(
      ([url, opts]) =>
        url === "/api/painel/reunioes" && opts?.method === "POST",
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "Iniciar Kickoff" }));
    const meetingPostCallsAfter = fetchMock.mock.calls.filter(
      ([url, opts]) =>
        url === "/api/painel/reunioes" && opts?.method === "POST",
    ).length;
    expect(meetingPostCallsAfter).toBe(meetingPostCallsBefore);
  });
});
