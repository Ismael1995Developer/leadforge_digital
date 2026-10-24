// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

vi.mock("@frontend/components/panel/tarefas/TarefaForm", () => ({
  TarefaForm: (props: {
    projectPlanStageId?: string;
    projectPlanStageCode?: string;
    projectPlanStageLabel?: string;
  }) => (
    <div data-testid="tarefa-form">
      {props.projectPlanStageId ?? "sem-etapa"}
      {" / "}
      {props.projectPlanStageCode ?? "sem-code"}
      {" / "}
      {props.projectPlanStageLabel ?? "sem-label"}
    </div>
  ),
}));

import { getSpace } from "@backend/lib/spaces/config";
import { ProjetoDetalheView } from "./ProjetoDetalheView";
import { EtapasTimeline } from "./EtapasTimeline";
import { ProjetoTarefasTab } from "./ProjetoTarefasTab";
import { ProjetoTicketsTab } from "./ProjetoTicketsTab";
import { makeCard, makeDetail, makeStages } from "./fixtures.test-utils";
import { buildPlanningEstimate } from "@backend/lib/planejamentos/planning-finance";
import type { ProjectWorkspaceDetailDTO } from "@backend/lib/planejamentos/workspace";

const fetchMock = vi.fn();
const SPACE = getSpace("myfamily");

function respond(body: unknown, ok = true, status = ok ? 200 : 500) {
  return Promise.resolve({ ok, status, json: async () => body });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderView(isAdmin = true) {
  return render(
    <ProjetoDetalheView projectId="plan-1" space={SPACE} isAdmin={isAdmin} />,
  );
}

describe("ProjetoDetalheView — estados", () => {
  it("skeleton enquanto carrega", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderView();
    expect(screen.getByTestId("projeto-detalhe-skeleton")).toBeVisible();
  });

  it("erro com retry", async () => {
    fetchMock
      .mockReturnValueOnce(respond({ error: "Instável" }, false))
      .mockReturnValueOnce(respond({ detail: makeDetail() }));
    renderView();
    expect(await screen.findByText("Instável")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(
      await screen.findByRole("heading", { name: "Integração B2B/B2C" }),
    ).toBeVisible();
  });

  it("404: projeto não encontrado, sem retry", async () => {
    fetchMock.mockReturnValueOnce(respond({ error: "x" }, false, 404));
    renderView();
    expect(await screen.findByText(/Projeto não encontrado/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });
});

describe("ProjetoDetalheView — cabeçalho e abas", () => {
  it("progresso ignora chamados: 8 de 10 tarefas com 5 tickets = 80%", async () => {
    fetchMock.mockReturnValue(respond({ detail: makeDetail() }));
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    const header = screen.getByRole("banner");
    expect(within(header).getByText("80%")).toBeVisible();

    const visao = screen.getByRole("tabpanel");
    expect(within(visao).getByText("8 / 10")).toBeVisible();
    expect(within(visao).getByText("5")).toBeVisible();
  });

  it("abas: Visão Geral, Etapas, Tarefas, Tickets", async () => {
    fetchMock.mockReturnValue(respond({ detail: makeDetail() }));
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(
      expect.arrayContaining(["Visão Geral", "Etapas", "Tarefas", "Tickets"]),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Tickets" }));
    expect(
      screen.getByText("Nenhum chamado relacionado ao projeto."),
    ).toBeVisible();
  });
});

// Rodada 2 — Tasks orientadas às etapas do Projeto (§7): "Nova tarefa" a
// partir do projeto precisa entregar contexto SUFICIENTE pro TarefaForm
// saber ProjectPlan + ProjectPlanStage + code da fase — não só o id.
describe("ProjetoDetalheView — Nova tarefa entrega o code/label reais da etapa ao TarefaForm", () => {
  it("clicar 'Nova tarefa' numa etapa com Tasks passa projectPlanStageCode/Label resolvidos de detail.stages", async () => {
    fetchMock.mockReturnValue(
      respond({
        detail: makeDetail({
          tasks: [
            {
              id: "t1",
              title: "Escrever casos de teste",
              status: "TODO",
              assigneeName: null,
              estimatedMinutes: null,
              trackedSeconds: 0,
              dueDate: null,
              projectPlanStageId: null,
              requiredForStageCompletion: false,
              stageOutcome: null,
              retestOfTaskId: null,
              activeRetestTaskId: null,
            },
          ],
        }),
      }),
    );
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });

    fireEvent.click(screen.getByRole("tab", { name: "Tarefas" }));
    const qa = screen.getByRole("region", { name: "Testes internos / QA" });
    fireEvent.click(within(qa).getByRole("button", { name: /Nova tarefa/ }));

    // makeStages("BETA") tem QA CONCLUÍDA (status DONE), id "stage-QA" —
    // o TarefaForm mockado ecoa exatamente o que recebeu.
    expect(screen.getByTestId("tarefa-form")).toHaveTextContent(
      "stage-QA / QA / Testes internos / QA",
    );
  });

  it("clicar 'Nova tarefa' no grupo 'Sem etapa' não inventa code/label — TarefaForm cai no comportamento padrão", async () => {
    fetchMock.mockReturnValue(
      respond({
        detail: makeDetail({
          tasks: [
            {
              id: "t1",
              title: "Tarefa sem etapa",
              status: "TODO",
              assigneeName: null,
              estimatedMinutes: null,
              trackedSeconds: 0,
              dueDate: null,
              projectPlanStageId: null,
              requiredForStageCompletion: false,
              stageOutcome: null,
              retestOfTaskId: null,
              activeRetestTaskId: null,
            },
          ],
        }),
      }),
    );
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });

    fireEvent.click(screen.getByRole("tab", { name: "Tarefas" }));
    const semEtapa = screen.getByRole("region", { name: "Sem etapa" });
    fireEvent.click(
      within(semEtapa).getByRole("button", { name: /Nova tarefa/ }),
    );

    expect(screen.getByTestId("tarefa-form")).toHaveTextContent(
      "sem-etapa / sem-code / sem-label",
    );
  });
});

describe("EtapasTimeline", () => {
  it("status em texto (não só cor), etapa atual marcada e sem ação duplicada", () => {
    render(
      <EtapasTimeline
        stages={makeStages("BETA")}
        currentStageCode="BETA"
        betaBugTrackedSeconds={0}
      />,
    );
    const atual = screen
      .getAllByRole("listitem")
      .find((li) => li.getAttribute("aria-current") === "step");
    expect(atual).toBeDefined();
    expect(
      within(atual as HTMLElement).getByText(/Atual · Em andamento/),
    ).toBeVisible();
    expect(screen.getAllByText("Concluída")).toHaveLength(4);
    // Avançar/voltar ficam só no controle do topo.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("projeto sem etapas explica onde inicializar", () => {
    render(
      <EtapasTimeline
        stages={[]}
        currentStageCode={null}
        betaBugTrackedSeconds={0}
      />,
    );
    expect(screen.getByText(/Inicializar etapas padrão/)).toBeVisible();
  });
});

describe("ProjetoTarefasTab", () => {
  it.each(["QA", "BETA"] as const)(
    "%s mostra histórico e oferece reteste somente à ponta elegível",
    (code) => {
      const onRetest = vi.fn();
      const base = {
        status: "DONE" as const,
        assigneeName: null,
        estimatedMinutes: null,
        trackedSeconds: 0,
        dueDate: null,
        projectPlanStageId: `stage-${code}`,
        requiredForStageCompletion: true,
        stageOutcome:
          code === "QA"
            ? ("REJECTED" as const)
            : ("CHANGES_REQUESTED" as const),
        retestOfTaskId: null,
        activeRetestTaskId: null,
      };
      render(
        <ProjetoTarefasTab
          stages={makeStages(code)}
          tasks={[
            { ...base, id: "a", title: "Original", activeRetestTaskId: "b" },
            {
              ...base,
              id: "b",
              title: "Segunda tentativa",
              retestOfTaskId: "a",
            },
            { ...base, id: "c", title: "Aprovada", stageOutcome: "APPROVED" },
            { ...base, id: "d", title: "Aberta", status: "TODO" },
          ]}
          canCreate
          onCreateInStage={vi.fn()}
          onCreateRetest={onRetest}
          doneStatuses={["DONE"]}
        />,
      );
      expect(
        screen.getByText(
          code === "QA" ? "Substituído por reteste" : "Nova homologação criada",
          { exact: false },
        ),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Tentativa anterior" }),
      ).toHaveAttribute("href", "/dashboard/tarefas?taskId=a");
      expect(
        screen.getAllByRole("button", { name: "Criar reteste" }),
      ).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Criar reteste" }));
      expect(onRetest).toHaveBeenCalledWith(
        expect.objectContaining({ id: "b" }),
        expect.objectContaining({ code }),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("agrupa por etapa, mostra vazio por etapa e 'Sem etapa'", () => {
    const onCreate = vi.fn();
    render(
      <ProjetoTarefasTab
        stages={makeStages("DEVELOPMENT")}
        tasks={[
          {
            id: "t1",
            title: "API de estoque",
            status: "IN_PROGRESS",
            assigneeName: "Ana",
            estimatedMinutes: 120,
            trackedSeconds: 3600,
            dueDate: "2026-09-20",
            projectPlanStageId: "stage-DEVELOPMENT",
            requiredForStageCompletion: true,
            stageOutcome: null,
            retestOfTaskId: null,
            activeRetestTaskId: null,
          },
          {
            id: "t2",
            title: "Tarefa solta",
            status: "TODO",
            assigneeName: null,
            estimatedMinutes: null,
            trackedSeconds: 0,
            dueDate: null,
            projectPlanStageId: null,
            requiredForStageCompletion: false,
            stageOutcome: null,
            retestOfTaskId: null,
            activeRetestTaskId: null,
          },
        ]}
        canCreate
        onCreateInStage={onCreate}
      />,
    );
    const dev = screen.getByRole("region", { name: "Desenvolvimento" });
    expect(
      within(dev).getByRole("link", { name: "API de estoque" }),
    ).toHaveAttribute("href", "/dashboard/tarefas?taskId=t1");
    const qa = screen.getByRole("region", { name: "Testes internos / QA" });
    expect(
      within(qa).getByText("Nenhuma tarefa planejada nesta etapa."),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Sem etapa" })).toBeVisible();

    fireEvent.click(within(dev).getByRole("button", { name: /Nova tarefa/ }));
    expect(onCreate).toHaveBeenCalledWith(
      "stage-DEVELOPMENT",
      "Desenvolvimento",
    );
  });
});

describe("ProjetoTicketsTab", () => {
  it("chamados separados, com etapa no vínculo, tipo e cobrança", () => {
    render(
      <ProjetoTicketsTab
        tickets={[
          {
            id: "k1",
            code: "MF-0041",
            subject: "Falha sincronismo",
            requesterName: "Cliente",
            status: "IN_PROGRESS",
            triageState: "READY",
            projectStageCodeAtLink: "BETA",
            workKind: "BUG",
            billingKind: "NON_BILLABLE_PROJECT",
            estimatedMinutes: 60,
            trackedSeconds: 80 * 60,
            complementaryHoursRequired: false,
            taskId: "task-k1",
          },
          {
            id: "k2",
            code: "MF-0042",
            subject: "Novo filtro",
            requesterName: "Cliente",
            status: "OPEN",
            triageState: "READY",
            projectStageCodeAtLink: "BETA",
            workKind: "IMPROVEMENT",
            billingKind: "BILLABLE",
            estimatedMinutes: 120,
            trackedSeconds: 0,
            complementaryHoursRequired: true,
            taskId: null,
          },
        ]}
      />,
    );
    expect(screen.getByText("MF-0041")).toBeVisible();
    expect(screen.getByText("Bug")).toBeVisible();
    expect(screen.getByText("Melhoria")).toBeVisible();
    expect(screen.getByText("Faturável")).toBeVisible();
    expect(screen.getByText("1h 20min")).toBeVisible();
    expect(screen.getByText("Horas complementares necessárias")).toBeVisible();
  });
});

describe("ProjetoDetalheView — C2.1", () => {
  it("origem do projeto: chamado com link para abrir", async () => {
    fetchMock.mockReturnValue(
      respond({
        detail: makeDetail({
          originTicket: {
            id: "ticket-7",
            code: "MF-0007",
            subject: "Pedido de integração",
          },
        }),
      }),
    );
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    expect(screen.getByText(/Origem: Chamado/)).toHaveTextContent(
      "Origem: Chamado MF-0007 — Pedido de integração",
    );
    expect(screen.getByRole("link", { name: /Abrir chamado/ })).toHaveAttribute(
      "href",
      "/dashboard/tickets?ticketId=ticket-7",
    );
  });

  it("projeto sem chamado de origem não mostra a linha de origem", async () => {
    fetchMock.mockReturnValue(respond({ detail: makeDetail() }));
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    expect(screen.queryByText(/Origem: Chamado/)).toBeNull();
  });

  it("colaborador vê reuniões, mas não o vínculo de reunião", async () => {
    fetchMock.mockReturnValue(respond({ detail: makeDetail() }));
    renderView(false);
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    expect(screen.getByRole("region", { name: "Reuniões" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Vincular reunião existente/ }),
    ).toBeNull();
  });

  it("admin vê o vínculo de reunião", async () => {
    fetchMock.mockReturnValue(respond({ detail: makeDetail() }));
    renderView(true);
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });
    expect(
      screen.getByRole("button", { name: /Vincular reunião existente/ }),
    ).toBeVisible();
  });
});

// Planejamento técnico: as horas estimadas são a soma das estimativas das
// tarefas — e a tarefa precisa poder ser criada dali, não só na aba Tarefas.
describe("ProjetoDetalheView — tarefas da estimativa no Planejamento técnico", () => {
  function planningDetail(planStatus: "IN_PROGRESS" | "IN_REVIEW") {
    const lifecycle = {
      plannedTaskMinutes: 120,
      criticalPathSummary: null,
      qaPlan: null,
      betaActive: false,
      betaDays: null,
      betaMonitoringFeeCents: null,
      warrantyDays: 30,
      extendedWarrantyFeeCents: null,
      finance: buildPlanningEstimate({
        plannedMinutes: 120,
        projectRate: { cents: 3000, source: "PROJECT_DEFAULT" },
        betaActive: false,
        betaDays: null,
        betaMonitoringFeeCents: null,
        warrantyDays: 30,
        extendedWarrantyFeeCents: null,
      }),
      planningApprovalStatus: "DRAFT",
      planningApprovedByClient: false,
      clientEmailValid: null,
      planningRevision: 1,
      risks: [],
      dependencies: [],
    } as unknown as ProjectWorkspaceDetailDTO["lifecycle"];
    return makeDetail({
      project: makeCard({
        planStatus,
        currentStage: {
          code: "PLANNING",
          label: "Planejamento técnico",
          status: "IN_PROGRESS",
          number: 2,
        },
      }),
      stages: makeStages("PLANNING"),
      lifecycle,
      tasks: [
        {
          id: "t1",
          title: "Mapear APIs",
          status: "TODO",
          assigneeName: null,
          estimatedMinutes: 120,
          trackedSeconds: 0,
          dueDate: null,
          projectPlanStageId: "stage-DEVELOPMENT",
          requiredForStageCompletion: true,
          stageOutcome: null,
          retestOfTaskId: null,
          activeRetestTaskId: null,
        },
      ],
    });
  }

  it("mostra as tarefas na Visão Geral e 'Adicionar tarefa' abre o formulário de sempre na etapa", async () => {
    fetchMock.mockReturnValue(
      respond({ detail: planningDetail("IN_PROGRESS") }),
    );
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });

    const visao = screen.getByRole("tabpanel");
    expect(
      within(visao).getByRole("link", { name: "Mapear APIs" }),
    ).toBeVisible();
    fireEvent.click(
      within(visao).getByRole("button", { name: "+ Adicionar tarefa" }),
    );

    expect(screen.getByTestId("tarefa-form")).toHaveTextContent(
      "stage-DEVELOPMENT / DEVELOPMENT / Desenvolvimento",
    );
  });

  it("projeto fora de andamento: lista visível, sem botão (mesma regra da aba Tarefas)", async () => {
    fetchMock.mockReturnValue(respond({ detail: planningDetail("IN_REVIEW") }));
    renderView();
    await screen.findByRole("heading", { name: "Integração B2B/B2C" });

    expect(screen.getByRole("link", { name: "Mapear APIs" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "+ Adicionar tarefa" }),
    ).toBeNull();
  });
});
