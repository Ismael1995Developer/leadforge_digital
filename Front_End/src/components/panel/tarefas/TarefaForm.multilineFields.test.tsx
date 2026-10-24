// @vitest-environment jsdom
/**
 * Campos multiline de Task (Descrição, Resultado/observações) passaram de
 * `rows={2}` + `resize-none` fixo pra `AutoResizeTextarea` — este arquivo
 * garante que a troca de elemento não mudou o contrato de dados: o valor
 * digitado continua indo pro payload igual antes, e o valor existente
 * continua carregando certo pra edição.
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
  { status: "DONE", label: "Concluído" },
];

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ task: { id: "task-1" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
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
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

describe("TarefaForm — campos multiline (AutoResizeTextarea)", () => {
  it("Descrição e Resultado/observações digitados chegam intactos no payload salvo", async () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Nova tarefa" },
    });
    fireEvent.change(screen.getByLabelText("Descrição"), {
      target: {
        value: "Linha 1 da descrição\nLinha 2\n\nLinha 4, pulou uma",
      },
    });
    fireEvent.change(
      screen.getByLabelText("Resultado / observações da atividade"),
      { target: { value: "Cliente pediu retorno\nna próxima semana" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Criar tarefa" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.find(([url]) => url === "/api/painel/tarefas"),
      ).toBeDefined(),
    );

    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas",
    )!;
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body.description).toBe(
      "Linha 1 da descrição\nLinha 2\n\nLinha 4, pulou uma",
    );
    expect(body.outcome).toBe("Cliente pediu retorno\nna próxima semana");
  });

  it("carrega descrição e resultado já salvos, com quebras de linha preservadas", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          description: "Descrição\nem várias\nlinhas já gravada",
          outcome: "Resultado\nanterior já gravado",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Descrição")).toHaveValue(
      "Descrição\nem várias\nlinhas já gravada",
    );
    expect(
      screen.getByLabelText("Resultado / observações da atividade"),
    ).toHaveValue("Resultado\nanterior já gravado");
  });

  it("Descrição e Resultado/observações usam o mínimo de 4 linhas (não mais rows=2)", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("Descrição") as HTMLTextAreaElement).rows,
    ).toBe(4);
    expect(
      (
        screen.getByLabelText(
          "Resultado / observações da atividade",
        ) as HTMLTextAreaElement
      ).rows,
    ).toBe(4);
  });

  it("edição: salvar preserva o texto existente quando o usuário não mexe no campo", async () => {
    render(
      <TarefaForm
        initial={makeInitial({
          description: "Texto original intacto",
          outcome: "Observação original intacta",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.find(
          ([url]) => url === "/api/painel/tarefas/task-1",
        ),
      ).toBeDefined(),
    );

    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas/task-1",
    )!;
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body.description).toBe("Texto original intacto");
    expect(body.outcome).toBe("Observação original intacta");
  });
});
