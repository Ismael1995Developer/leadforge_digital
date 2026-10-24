// @vitest-environment jsdom
/**
 * Veredito estruturado da fase (Rodada 3, §9) — o select "Resultado do
 * teste"/"Resultado da homologação", distinto do campo de texto livre
 * `outcome` (evidência). Só aparece em QA/Beta, com o subconjunto de valores
 * de cada etapa (§6) — nunca os 4 valores do enum inteiro.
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

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "TODO", label: "A Fazer" },
  { status: "DONE", label: "Concluído" },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ task: {} }) });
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
    projectPlanStageCode: null,
    projectPlanStageLabel: null,
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

describe("TarefaForm — Rodada 4", () => {
  it.each(["QA", "BETA"] as const)(
    "%s: concluir exige resultado e envia status + veredito juntos",
    async (code) => {
      render(
        <TarefaForm
          initial={makeInitial({
            projectPlanId: "plan-1",
            projectPlanStageId: "stage-1",
            projectPlanStageCode: code,
            requiredForStageCompletion: true,
          })}
          statusOptions={STATUS_OPTIONS}
          showClients={false}
          showAssignee={false}
          space="marketing"
          doneStatuses={["DONE"]}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));
      // Concluir valida o formulário inteiro (assíncrono) — espera a
      // tentativa sem veredito terminar antes do próximo clique.
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Concluir tarefa" }),
        ).not.toBeDisabled(),
      );
      expect(
        fetchMock.mock.calls.filter(
          ([url]) => url === "/api/painel/tarefas/task-1",
        ),
      ).toHaveLength(0);
      const verdict = code === "QA" ? "REJECTED" : "CHANGES_REQUESTED";
      fireEvent.change(
        screen.getByLabelText(
          code === "QA" ? "Resultado do teste" : "Resultado da homologação",
        ),
        { target: { value: verdict } },
      );
      fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));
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
      // Veredito e status no MESMO PATCH, junto com os demais campos.
      expect(JSON.parse((call[1] as RequestInit).body as string)).toMatchObject(
        {
          status: "DONE",
          stageOutcome: verdict,
        },
      );
    },
  );

  it("reteste abre sem gravar e salva nova tentativa com checklist reiniciada, sem evidência/tempo", async () => {
    render(
      <TarefaForm
        projectPlanId="plan-1"
        projectPlanStageId="stage-1"
        projectPlanStageCode="QA"
        retestOf={{
          id: "original",
          title: "Login",
          description: "Validar acesso",
          checklist: [{ text: "Entrar", done: true }],
        }}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        doneStatuses={["DONE"]}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByDisplayValue("Reteste: Login")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Validar acesso")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([, init]) => (init as RequestInit)?.method === "POST",
      ),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Criar tarefa/ }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.find(([url]) => url === "/api/painel/tarefas"),
      ).toBeDefined(),
    );
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas",
    )!;
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body).toMatchObject({
      title: "Reteste: Login",
      description: "Validar acesso",
      retestOfTaskId: "original",
      stageOutcome: "PENDING",
      requiredForStageCompletion: true,
      checklist: [{ text: "Entrar", done: false }],
    });
    expect(body.outcome).toBeUndefined();
    expect(body.trackedSeconds).toBeUndefined();
  });

  it("veredito concluído fica desabilitado também fora do MyFamily", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          status: "DONE",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-1",
          projectPlanStageCode: "QA",
          stageOutcome: "REJECTED",
          requiredForStageCompletion: true,
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        doneStatuses={["DONE"]}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Resultado do teste")).toBeDisabled();
  });
});

describe("TarefaForm — bloco 'Resultado do teste'/'Resultado da homologação' (§9)", () => {
  it("QA: bloco aparece com o título 'Resultado do teste'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Resultado do teste")).toBeInTheDocument();
  });

  it("BETA: bloco aparece com o título 'Resultado da homologação'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-5",
          projectPlanStageCode: "BETA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Resultado da homologação"),
    ).toBeInTheDocument();
  });

  it("DEVELOPMENT: bloco não aparece", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3b",
          projectPlanStageCode: "DEVELOPMENT",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(/Resultado do teste/)).toBeNull();
    expect(screen.queryByLabelText(/Resultado da homologação/)).toBeNull();
  });

  it("Task avulsa (sem projeto): bloco não aparece", () => {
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
    expect(screen.queryByLabelText(/Resultado do teste/)).toBeNull();
  });

  it("QA: só oferece Pendente/Aprovado/Reprovado — nunca 'Ajustes necessários'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const select = screen.getByLabelText(
      "Resultado do teste",
    ) as HTMLSelectElement;
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels).toEqual(["Pendente", "Aprovado", "Reprovado"]);
  });

  it("BETA: só oferece Pendente/Aprovado/Ajustes necessários — nunca 'Reprovado'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-5",
          projectPlanStageCode: "BETA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const select = screen.getByLabelText(
      "Resultado da homologação",
    ) as HTMLSelectElement;
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels).toEqual(["Pendente", "Aprovado", "Ajustes necessários"]);
  });

  it("sem veredito ainda: o select começa em Pendente (nunca 'sem seleção')", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          stageOutcome: null,
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Resultado do teste")).toHaveValue("PENDING");
  });

  it("veredito já gravado (REJECTED) carrega selecionado", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          stageOutcome: "REJECTED",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Resultado do teste")).toHaveValue("REJECTED");
  });

  it("DONE + REJECTED é permitido: status e stageOutcome são independentes", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          status: "DONE",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          stageOutcome: "REJECTED",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        doneStatuses={["DONE"]}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // Ambos coexistem na tela sem um sobrescrever o outro.
    expect(screen.getByLabelText("Status")).toHaveValue("DONE");
    expect(screen.getByLabelText("Resultado do teste")).toHaveValue("REJECTED");
  });

  it("selecionar Reprovado e salvar envia stageOutcome no payload", async () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Resultado do teste"), {
      target: { value: "REJECTED" },
    });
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
    expect(body.stageOutcome).toBe("REJECTED");
  });

  it("Task avulsa: 'Concluir tarefa' (handleConclude) não envia stageOutcome", async () => {
    render(
      <TarefaForm
        initial={makeInitial({ status: "TODO" })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        doneStatuses={["DONE"]}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Concluir tarefa" }));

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
    // "Concluir" nunca vira aprovação automática — leva os campos do
    // formulário, mas stageOutcome nem existe na chave.
    expect(body).toMatchObject({ status: "DONE", title: "Tarefa existente" });
    expect("stageOutcome" in body).toBe(false);
  });
});
