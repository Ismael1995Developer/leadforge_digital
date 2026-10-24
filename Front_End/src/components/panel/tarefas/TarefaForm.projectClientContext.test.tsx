// @vitest-environment jsdom
/**
 * Cliente do projeto herdado na Task (Rodada 3, §4) — sempre lido do
 * ProjectPlan, nunca copiado. Aqui só a exibição (readonly); a garantia de
 * "nunca fica desatualizado" é testada no backend
 * (lib/tarefas/repository.projectPlanClientInfo.integration.test.ts —
 * attachProjectPlanClientInfo resolve ao vivo a cada leitura).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { TarefaForm } from "./TarefaForm";
import type { KanbanColumn } from "@backend/lib/spaces/config";
import type { TaskDTO } from "@backend/lib/tarefas/types";

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "TODO", label: "A Fazer" },
  { status: "DONE", label: "Concluído" },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
  );
});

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

describe("TarefaForm — Cliente herdado do ProjectPlan (§4)", () => {
  it("Task vinculada a projeto COM cliente mostra o nome herdado", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectName: "Site institucional",
          projectPlanClientName: "Padaria Bom Pão",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(screen.getByText("Padaria Bom Pão")).toBeInTheDocument();
  });

  it("Task vinculada a projeto INTERNO (sem cliente) mostra 'Sem cliente'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectName: "Migração interna",
          projectPlanClientName: null,
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Sem cliente")).toBeInTheDocument();
  });

  it("nenhum select/input de Cliente aparece na Task — é sempre texto, nunca editável", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanClientName: "Padaria Bom Pão",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // showClients=false já tira o select "Cliente" de tarefa avulsa — aqui
    // confirmamos que o valor herdado é <p>, não vira <select>/<input> só
    // porque a Task tem projeto.
    expect(screen.queryByRole("combobox", { name: /cliente/i })).toBeNull();
  });

  it("CRIAÇÃO a partir do projeto (props, não initial) também mostra o cliente herdado", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanName="Site institucional"
        projectPlanClientName="Padaria Bom Pão"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Padaria Bom Pão")).toBeInTheDocument();
  });

  it("Task avulsa permanece igual: nenhuma linha 'Cliente' de projeto aparece", () => {
    render(
      <TarefaForm
        initial={makeInitial({})}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText("Cliente")).not.toBeInTheDocument();
  });
});
