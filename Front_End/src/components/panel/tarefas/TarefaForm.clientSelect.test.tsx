// @vitest-environment jsdom
/**
 * Cliente vinculado continua selecionado ao reabrir a tarefa.
 *
 * A lista de clientes chega por fetch DEPOIS de o formulário montar. Num
 * <select> não-controlado o valor salvo é aplicado antes de a <option>
 * existir, o navegador cai na primeira opção ("Sem cliente") e nada reaplica
 * depois — a tarefa parecia sem cliente, embora o vínculo estivesse gravado.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { TarefaForm } from "./TarefaForm";
import type { KanbanColumn } from "@backend/lib/spaces/config";
import type { TaskDTO } from "@backend/lib/tarefas/types";

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "TODO", label: "A Fazer" },
  { status: "DONE", label: "Concluído" },
];

const CLIENTS = [
  { id: "c-1", companyName: "Açougue Central" },
  { id: "c-2", companyName: "Padaria Bom Pão" },
];

function stubFetch() {
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      String(url).startsWith("/api/painel/clientes")
        ? { clients: CLIENTS }
        : {},
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeInitial(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "task-1",
    tenantId: "leadforge",
    space: "marketing",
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
    projectPlanStageCode: null,
    projectPlanStageLabel: null,
    projectPlanClientName: null,
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

function renderForm(initial?: TaskDTO) {
  return render(
    <TarefaForm
      initial={initial}
      statusOptions={STATUS_OPTIONS}
      showClients
      showAssignee={false}
      space="marketing"
      onSuccess={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
}

describe("TarefaForm — select de Cliente com lista assíncrona", () => {
  it("ao reabrir, o cliente salvo aparece selecionado depois que a lista carrega", async () => {
    stubFetch();
    renderForm(makeInitial({ clientId: "c-2" }));

    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    const select = screen.getByLabelText("Cliente") as HTMLSelectElement;
    expect(select.value).toBe("c-2");
    expect(select.selectedOptions[0].textContent).toBe("Padaria Bom Pão");
  });

  it("tarefa sem cliente continua em 'Sem cliente'", async () => {
    stubFetch();
    renderForm(makeInitial({ clientId: null }));

    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    expect((screen.getByLabelText("Cliente") as HTMLSelectElement).value).toBe(
      "",
    );
  });

  it("trocar o cliente depois de carregada a lista mantém a escolha", async () => {
    stubFetch();
    renderForm(makeInitial({ clientId: "c-2" }));

    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    const select = screen.getByLabelText("Cliente") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "c-1" } });
    expect(select.value).toBe("c-1");
    fireEvent.change(select, { target: { value: "" } });
    expect(select.value).toBe("");
  });
});
