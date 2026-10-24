// @vitest-environment jsdom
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
  { status: "DONE", label: "Concluído" },
];

/** Meio-dia em America/Sao_Paulo (UTC-3), como instante UTC explícito — o
 *  atalho de prazo resolve "hoje" pelo fuso da operação
 *  (DateShortcuts/todayInDefaultTimezone), não pelo fuso do processo que
 *  roda o teste. `new Date(y, m, d)` (meia-noite LOCAL) quebra no CI, que
 *  roda em UTC, não em America/Sao_Paulo (só o sandbox de dev roda em SP
 *  por coincidência) — mesma técnica de `spInstant` em
 *  activity-monitor.integration.test.ts. `month` é 1-indexado. */
function spNoon(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 15, 0, 0));
}

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ task: { id: "task-1" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.setSystemTime(spNoon(2026, 8, 18)); // 18/ago/2026, terça
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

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

describe("TarefaForm — atalhos de prazo (isolamento por Space)", () => {
  it("1. showTaskDateShortcuts ausente/false: nenhum atalho renderiza (demais spaces inalterados)", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Hoje" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Personalizado" }),
    ).not.toBeInTheDocument();
  });

  it("2. showTaskDateShortcuts=true: mostra os 6 atalhos + Personalizado", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    for (const label of [
      "Hoje",
      "Amanhã",
      "3 dias",
      "5 dias",
      "7 dias",
      "15 dias",
      "Personalizado",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
  });
});

describe("TarefaForm — atalhos de prazo (comportamento)", () => {
  it("3. clicar em '7 dias' preenche o campo Prazo existente (input nativo continua editável depois)", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "7 dias" }));
    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-08-25");

    // Alteração manual posterior continua permitida.
    fireEvent.change(screen.getByLabelText("Prazo"), {
      target: { value: "2026-09-01" },
    });
    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-09-01");
  });

  it("4. 'Personalizado' foca o date picker nativo sem alterar o valor atual", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Personalizado" }));
    expect(screen.getByLabelText("Prazo")).toHaveFocus();
    expect(screen.getByLabelText("Prazo")).toHaveValue("");
  });

  it("5. editar tarefa JÁ VENCIDA: atalho calcula a partir de HOJE, não a partir do prazo antigo", () => {
    const overdue = makeInitial({ dueDate: "2026-01-05" }); // bem no passado
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        initial={overdue}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-01-05");
    fireEvent.click(screen.getByRole("button", { name: "3 dias" }));
    // 18/ago (hoje mockado) + 3 = 21/ago — nunca calculado sobre 05/jan.
    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-08-21");
  });

  it("6. após refresh (novo mount do form), atalhos continuam calculando a partir do dia atual", () => {
    const { unmount } = render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-08-18");
    unmount();

    // Simula refresh: avança o relógio um dia e remonta o form do zero.
    vi.setSystemTime(spNoon(2026, 8, 19));
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(screen.getByLabelText("Prazo")).toHaveValue("2026-08-19");
  });

  it("7. salvar após usar atalho envia o dueDate calculado pro backend (createTask)", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        showTaskDateShortcuts
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Tarefa com atalho" },
    });
    fireEvent.click(screen.getByRole("button", { name: "5 dias" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas",
    );
    const body = JSON.parse(call![1].body);
    expect(body.dueDate).toBe("2026-08-23"); // 18/ago + 5
  });
});
