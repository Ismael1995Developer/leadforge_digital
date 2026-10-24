// @vitest-environment jsdom
/**
 * Tasks orientadas às etapas do Projeto (Rodada 2). Cobre:
 *  - rótulo/texto de apoio de Descrição/Resultado adaptados por
 *    `ProjectPlanStage.code` (nunca pelo label editável);
 *  - o bloco de contexto "Projeto"/"Etapa" (§4);
 *  - a exceção ao MyFamily-simplifica-o-formulário: Task de PROJETO mostra
 *    Resultado/observações mesmo em MyFamily (é onde QA/Beta/Garantia
 *    registram o resultado da fase — sem isto os textos por etapa nunca
 *    apareceriam pra ninguém, já que hoje 100% dos ProjectPlan reais são do
 *    MyFamily); Task AVULSA em MyFamily continua sem o campo, como sempre.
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
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

describe("TarefaForm — rótulos contextuais por etapa (CRIAÇÃO, via props)", () => {
  it("BACKLOG: Descrição e Resultado usam os labels/helpers do levantamento", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanName="Site novo"
        projectPlanStageId="stage-1"
        projectPlanStageCode="BACKLOG"
        projectPlanStageLabel="Backlog / Levantamento"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Levantamento / ideia")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "Registre o que deve ser pesquisado, avaliado ou explorado.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Conclusões do levantamento"),
    ).toBeInTheDocument();
  });

  it("QA: Descrição e Resultado usam os labels de teste, não os genéricos", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanName="Site novo"
        projectPlanStageId="stage-3"
        projectPlanStageCode="QA"
        projectPlanStageLabel="Testes internos / QA"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Cenário / objetivo do teste"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Resultado / evidências do teste"),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Resultado / observações da atividade"),
    ).not.toBeInTheDocument();
  });

  it("PLANNING: Resultado usa 'Plano / decisão técnica'", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanStageId="stage-2"
        projectPlanStageCode="PLANNING"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Plano / decisão técnica"),
    ).toBeInTheDocument();
  });

  it("BETA: Resultado usa 'Feedback / resultado do beta'", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanStageId="stage-5"
        projectPlanStageCode="BETA"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Feedback / resultado do beta"),
    ).toBeInTheDocument();
  });

  it("WARRANTY: Resultado usa 'Solução / resultado'", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanStageId="stage-6"
        projectPlanStageCode="WARRANTY"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Solução / resultado")).toBeInTheDocument();
  });

  it("CLOSING: Resultado usa 'Registro de encerramento'", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanStageId="stage-7"
        projectPlanStageCode="CLOSING"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Registro de encerramento"),
    ).toBeInTheDocument();
  });

  it("DEVELOPMENT: Resultado usa 'Notas de implementação'", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        projectPlanId="plan-1"
        projectPlanStageId="stage-3b"
        projectPlanStageCode="DEVELOPMENT"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Notas de implementação")).toBeInTheDocument();
  });
});

describe("TarefaForm — a regra usa CODE, nunca o label customizado", () => {
  it("label da etapa renomeado (Rodada 2 §2) não muda qual metadata é aplicada — o code é que decide", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          // Label totalmente diferente do template — simula renomeação.
          projectPlanStageLabel: "Homologação com o Zé",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // O CAMPO usa os rótulos de QA (code), mesmo com label renomeado.
    expect(
      screen.getByLabelText("Resultado / evidências do teste"),
    ).toBeInTheDocument();
    // O BLOCO DE CONTEXTO mostra o label renomeado — é onde ele deveria
    // aparecer (só exibição), nunca no rótulo do campo.
    expect(screen.getByText("Homologação com o Zé")).toBeInTheDocument();
  });
});

describe("TarefaForm — Task avulsa mantém os labels de sempre", () => {
  it("sem projectPlanId/projectPlanStageId: Descrição e Resultado ficam com o texto padrão", () => {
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
    expect(screen.getByLabelText("Descrição")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Resultado / observações da atividade"),
    ).toBeInTheDocument();
  });

  it("Task de projeto SEM etapa classificada ainda (sem code): também cai no texto padrão", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: null,
          projectPlanStageCode: null,
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Descrição")).toBeInTheDocument();
  });
});

describe("TarefaForm — bloco de contexto do projeto (§4)", () => {
  it("Task avulsa: nenhum bloco 'Projeto'/'Etapa' aparece", () => {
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
    expect(screen.queryByText("Etapa")).not.toBeInTheDocument();
  });

  it("Task de projeto: mostra Projeto e Etapa, só leitura", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectName: "Site institucional",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          projectPlanStageLabel: "Testes internos / QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Projeto")).toBeInTheDocument();
    expect(screen.getByText("Site institucional")).toBeInTheDocument();
    expect(screen.getByText("Etapa")).toBeInTheDocument();
    expect(screen.getByText("Testes internos / QA")).toBeInTheDocument();
    // Cliente do PROJETO (Rodada 3) — aqui sem projectPlanClientName no
    // fixture, cai no fallback "Sem cliente". Cobertura completa (com
    // cliente de verdade, herança, troca) em
    // TarefaForm.projectClientContext.test.tsx.
    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(screen.getByText("Sem cliente")).toBeInTheDocument();
  });

  it("Task de projeto sem etapa classificada: mostra só 'Projeto', sem a linha 'Etapa'", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectName: "Site institucional",
          projectPlanId: "plan-1",
          projectPlanStageId: null,
          projectPlanStageCode: null,
          projectPlanStageLabel: null,
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Projeto")).toBeInTheDocument();
    expect(screen.queryByText("Etapa")).not.toBeInTheDocument();
  });

  it("bloco de contexto quebra linha no mobile (flex-wrap, sem largura fixa)", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectName: "Site institucional",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          projectPlanStageLabel: "Testes internos / QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const projetoLabel = screen.getByText("Projeto");
    const row = projetoLabel.parentElement?.parentElement;
    expect(row).toHaveClass("flex-wrap");
  });
});

describe("TarefaForm — MyFamily: exceção pra Task de projeto no campo Resultado", () => {
  it("Task AVULSA em MyFamily: Resultado continua escondido (comportamento original preservado)", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByLabelText("Resultado / observações da atividade"),
    ).not.toBeInTheDocument();
  });

  it("Task de PROJETO em MyFamily: Resultado aparece, com o label da fase (QA)", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          space: "myfamily",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          projectPlanStageLabel: "Testes internos / QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Resultado / evidências do teste"),
    ).toBeInTheDocument();
  });

  it("Task de PROJETO em MyFamily criada agora (props, não initial) também mostra Resultado", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        projectPlanId="plan-1"
        projectPlanStageId="stage-2"
        projectPlanStageCode="PLANNING"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Plano / decisão técnica"),
    ).toBeInTheDocument();
  });
});

describe("TarefaForm — conteúdo existente não é alterado, só o rótulo", () => {
  it("valor de description/outcome já salvo carrega igual, mesmo com o label trocado pela fase", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          description: "Texto de descrição já salvo antes",
          outcome: "Resultado já salvo antes",
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          projectPlanStageLabel: "Testes internos / QA",
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Cenário / objetivo do teste")).toHaveValue(
      "Texto de descrição já salvo antes",
    );
    expect(
      screen.getByLabelText("Resultado / evidências do teste"),
    ).toHaveValue("Resultado já salvo antes");
  });
});

describe("TarefaForm — checklist e timer continuam funcionando numa Task de projeto", () => {
  it("checklist da Task de projeto renderiza normalmente (mesmo componente de sempre)", () => {
    render(
      <TarefaForm
        initial={makeInitial({
          projectPlanId: "plan-1",
          projectPlanStageId: "stage-3",
          projectPlanStageCode: "QA",
          checklist: [{ text: "Cenário 1: login", done: false }],
        })}
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByDisplayValue("Cenário 1: login")).toBeInTheDocument();
    // Botão do cronômetro (Tempo executado) continua presente.
    expect(screen.getByText("Tempo executado")).toBeInTheDocument();
  });
});
