// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

vi.mock("@/components/panel/tarefas/TarefaForm", () => ({
  TarefaForm: (props: { projectPlanStageId?: string }) => (
    <div data-testid="tarefa-form">
      {props.projectPlanStageId ?? "sem-etapa"}
    </div>
  ),
}));

import { getSpace } from "@/lib/spaces/config";
import { ProjetoDetalheView } from "./ProjetoDetalheView";
import { EtapasTimeline } from "./EtapasTimeline";
import { ProjetoTarefasTab } from "./ProjetoTarefasTab";
import { ProjetoTicketsTab } from "./ProjetoTicketsTab";
import { makeDetail, makeStages } from "./fixtures.test-utils";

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

describe("EtapasTimeline", () => {
  it("status em texto (não só cor) e etapa atual marcada", () => {
    render(
      <EtapasTimeline
        stages={makeStages("BETA")}
        currentStageCode="BETA"
        betaBugTrackedSeconds={0}
        canAdvance={false}
        onAdvance={async () => null}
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
    expect(screen.queryByRole("button", { name: "Avançar etapa" })).toBeNull();
  });

  it("avançar envia a etapa atual e mostra o erro do servidor", async () => {
    const onAdvance = vi.fn().mockResolvedValue("Esta etapa já foi concluída.");
    render(
      <EtapasTimeline
        stages={makeStages("QA")}
        currentStageCode="QA"
        betaBugTrackedSeconds={0}
        canAdvance
        onAdvance={onAdvance}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Avançar etapa" }));
    expect(screen.getByText(/Concluir/)).toHaveTextContent(
      "Concluir Testes internos / QA e iniciar Beta / Homologação?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(onAdvance).toHaveBeenCalledWith("QA"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta etapa já foi concluída.",
    );
  });
});

describe("ProjetoTarefasTab", () => {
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
