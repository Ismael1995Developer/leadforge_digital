// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { BoltenCostForecastPanel } from "./BoltenCostForecastPanel";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const forecast = {
  month: { competencia: "2026-10", year: 2026, month: 10, daysInMonth: 31 },
  clients: [
    {
      clientId: "c1",
      clientName: "Loja Alfa",
      revenueBRL: 150,
      boltenCostBRL: 60,
      otherKnownCostsBRL: 0,
      marginBRL: 90,
      marginPercent: 60,
      revenueIncomplete: false,
      lines: [
        {
          clientId: "c1",
          clientName: "Loja Alfa",
          featureKey: "bolten.ai_agent",
          toolName: "Agente de IA",
          billingMode: "PER_CLIENT_MONTHLY",
          units: 1,
          unitCostBRL: 60,
          activeDays: 31,
          daysInMonth: 31,
          forecastCostBRL: 60,
          forecastRevenueBRL: 150,
          revenueIncomplete: false,
        },
      ],
    },
  ],
  totals: {
    revenueBRL: 150,
    boltenCostBRL: 60,
    marginBRL: 90,
    clientsWithoutRevenue: 0,
  },
  contractTitlesByClient: { c1: ["Plano Pro"] },
};

describe("BoltenCostForecastPanel", () => {
  it("mostra os avisos de estimativa e os valores previstos", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ forecast }),
    });
    render(<BoltenCostForecastPanel />);

    expect(await screen.findByText("Loja Alfa")).toBeInTheDocument();
    expect(
      screen.getByText(
        /não considera ainda a data real de desativação\/reativação Bolten/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /O custo real será conciliado com a fatura da Bolten em etapa posterior/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Taxa Mercado Pago: não calculada/),
    ).toBeInTheDocument();
    expect(screen.getByText("Plano Pro")).toBeInTheDocument();
    expect(screen.getByText("Agente de IA")).toBeInTheDocument();
    expect(screen.getByText("31/31")).toBeInTheDocument();
    expect(screen.getByText("60%")).toBeInTheDocument();
  });

  it("não renderiza nada (nem pede custo) para quem não tem permissão", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    const { container } = render(<BoltenCostForecastPanel />);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByText(/Custo Bolten previsto/)).not.toBeInTheDocument();
  });

  it("só faz GET: o painel não tem mutation", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ forecast }),
    });
    render(<BoltenCostForecastPanel />);
    await screen.findByText("Loja Alfa");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toBeUndefined();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
