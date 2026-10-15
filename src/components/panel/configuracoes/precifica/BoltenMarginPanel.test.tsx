// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { BoltenMarginPanel } from "./BoltenMarginPanel";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = {
  clientId: "c1",
  clientName: "Loja Alfa",
  planKey: "service:s1",
  planName: "Plano Growth",
  revenueApurada: true,
  revenueExpected: 500,
  revenueRealized: 300,
  boltenForecast: 60,
  boltenReal: null,
  otherCostsExpected: 40,
  otherCostsRealized: 0,
  status: "FECHADO",
  marginEstimated: 400,
  marginEstimatedPct: 80,
  marginRealized: null,
  marginRealizedPct: null,
};

const totals = {
  revenueExpected: 500,
  revenueRealized: 300,
  boltenForecast: 60,
  boltenReal: null,
  otherCostsExpected: 40,
  otherCostsRealized: 0,
  costExpected: 100,
  costRealized: null,
  marginEstimated: 400,
  marginEstimatedPct: 80,
  marginRealized: null,
  marginRealizedPct: null,
  clients: 1,
  clientsWithoutRevenue: 0,
};

function report(overrides: Record<string, unknown> = {}) {
  return {
    competence: "2026-10",
    status: "FECHADO",
    availableCompetences: ["2026-10"],
    rows: [row],
    totals,
    byPlan: [{ ...totals, planKey: "service:s1", planName: "Plano Growth" }],
    clients: [{ id: "c1", name: "Loja Alfa" }],
    plans: [{ key: "service:s1", name: "Plano Growth" }],
    ...overrides,
  };
}

const ok = (json: unknown) => ({
  ok: true,
  status: 200,
  json: async () => json,
});

describe("BoltenMarginPanel", () => {
  it("fechado: margem estimada visível e realizada como 'Não conciliado'", async () => {
    fetchMock.mockResolvedValue(ok({ report: report() }));
    render(<BoltenMarginPanel />);

    expect(
      await screen.findByText("Fechado — previsto congelado"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Loja Alfa").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/80%/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Não conciliado").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Margem estimada").length).toBeGreaterThan(0);
    expect(screen.getByText("Realizada: não conciliado")).toBeInTheDocument();
  });

  it("conciliado: margem realizada em destaque", async () => {
    const realized = {
      ...row,
      status: "CONCILIADO",
      boltenReal: 80,
      marginRealized: 180,
      marginRealizedPct: 60,
    };
    fetchMock.mockResolvedValue(
      ok({
        report: report({
          status: "CONCILIADO",
          rows: [realized],
          totals: {
            ...totals,
            boltenReal: 80,
            costRealized: 120,
            marginRealized: 180,
            marginRealizedPct: 60,
          },
        }),
      }),
    );
    render(<BoltenMarginPanel />);
    expect(
      await screen.findByText("Conciliado — custo Bolten real"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Realizada: não conciliado")).toBeNull();
    expect(screen.getAllByText(/60%/).length).toBeGreaterThan(0);
  });

  it("sem receita apurada: não mostra margem nem percentual", async () => {
    fetchMock.mockResolvedValue(
      ok({
        report: report({
          rows: [
            {
              ...row,
              revenueApurada: false,
              revenueExpected: null,
              revenueRealized: null,
              marginEstimated: null,
              marginEstimatedPct: null,
            },
          ],
          totals: { ...totals, clientsWithoutRevenue: 1 },
        }),
      }),
    );
    render(<BoltenMarginPanel />);
    expect(
      (await screen.findAllByText("Receita não apurada")).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("Clientes sem receita apurada"),
    ).toBeInTheDocument();
  });

  it("em andamento avisa que é estimativa ao vivo", async () => {
    fetchMock.mockResolvedValue(
      ok({ report: report({ status: "EM_ANDAMENTO" }) }),
    );
    render(<BoltenMarginPanel />);
    expect(
      await screen.findByText(/Estimativa ao vivo: receita e custo/),
    ).toBeInTheDocument();
  });

  it("não-admin (403): não renderiza nada", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    const { container } = render(<BoltenMarginPanel />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
