// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { BoltenAccrualPanel } from "./BoltenAccrualPanel";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const line = {
  clientId: "c1",
  clientName: "Loja Alfa",
  featureKey: "bolten.ai_agent",
  toolName: "Agente de IA",
  billingMode: "PER_CLIENT_MONTHLY",
  unitDays: 21,
  activeDays: 21,
  offDays: 10,
  daysInMonth: 31,
  unitCostSnapshot: 60,
  forecastAmount: 40.65,
  realAmount: null,
  linkEstimated: false,
};

function report(overrides: Record<string, unknown> = {}) {
  return {
    competence: "2026-10",
    status: "FECHADO",
    availableCompetences: ["2026-11", "2026-10"],
    summary: {
      forecastBRL: 40.65,
      realBRL: null,
      differenceBRL: null,
      differencePercent: null,
    },
    payable: {
      invoiceId: "i1",
      status: "PENDING",
      amount: 40.65,
      paidAmount: null,
      dueDate: "2026-11-10",
    },
    canReconcile: false,
    canClose: false,
    lines: [line],
    ...overrides,
  };
}

function ok(json: unknown) {
  return { ok: true, status: 200, json: async () => json };
}

describe("BoltenAccrualPanel", () => {
  it("fechado e não conciliado: real aparece como 'Não conciliado', nunca zero", async () => {
    fetchMock.mockResolvedValue(ok({ report: report() }));
    render(<BoltenAccrualPanel />);

    expect(
      await screen.findByText("Fechado (previsto congelado)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Não conciliado")).toBeInTheDocument();
    expect(screen.getByText("Loja Alfa")).toBeInTheDocument();
    expect(screen.getByText("21/31")).toBeInTheDocument();
    expect(screen.getByText("não conciliado")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Conciliar competência" }),
    ).toBeNull();
    // Fechado = congelado: nada a fechar de novo.
    expect(
      screen.queryByRole("button", { name: "Fechar apuração" }),
    ).toBeNull();
    expect(screen.getByText(/valor provisório/)).toBeInTheDocument();
  });

  it("em andamento: avisa que é cálculo ao vivo", async () => {
    fetchMock.mockResolvedValue(
      ok({ report: report({ status: "EM_ANDAMENTO", payable: null }) }),
    );
    render(<BoltenAccrualPanel />);
    expect(await screen.findByText("Em andamento")).toBeInTheDocument();
    expect(screen.getByText(/Cálculo ao vivo/)).toBeInTheDocument();
  });

  it("mês encerrado ainda sem fechamento: oferece fechar (congelar) e envia a ação", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? ok({ result: {} })
        : ok({
            report: report({
              status: "EM_ANDAMENTO",
              payable: null,
              canClose: true,
            }),
          }),
    );
    render(<BoltenAccrualPanel />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Fechar apuração" }),
    );

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(JSON.parse(post?.[1].body)).toEqual({
        action: "close",
        competence: "2026-10",
      });
    });
  });

  it("mês corrente em andamento não oferece fechar", async () => {
    fetchMock.mockResolvedValue(
      ok({ report: report({ status: "EM_ANDAMENTO", payable: null }) }),
    );
    render(<BoltenAccrualPanel />);
    await screen.findByText("Em andamento");
    expect(
      screen.queryByRole("button", { name: "Fechar apuração" }),
    ).toBeNull();
  });

  it("vínculo estimado é sinalizado na linha", async () => {
    fetchMock.mockResolvedValue(
      ok({ report: report({ lines: [{ ...line, linkEstimated: true }] }) }),
    );
    render(<BoltenAccrualPanel />);
    expect(await screen.findByText(/vínculo estimado/)).toBeInTheDocument();
  });

  it("conciliado: real, diferença e linhas com real rateado", async () => {
    fetchMock.mockResolvedValue(
      ok({
        report: report({
          status: "CONCILIADO",
          summary: {
            forecastBRL: 40.65,
            realBRL: 45,
            differenceBRL: 4.35,
            differencePercent: 10.7,
          },
          payable: {
            invoiceId: "i1",
            status: "PAID",
            amount: 45,
            paidAmount: 45,
            dueDate: "2026-11-10",
          },
          lines: [{ ...line, realAmount: 45 }],
        }),
      }),
    );
    render(<BoltenAccrualPanel />);

    expect(await screen.findByText("Conciliado")).toBeInTheDocument();
    expect(screen.getAllByText(/R\$\s?45,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/10,7%/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Fechar apuração" }),
    ).toBeNull();
  });

  it("conta paga: oferece conciliar e recarrega ao concluir", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return ok({ result: {} });
      return ok({
        report: report({
          canReconcile: true,
          payable: {
            invoiceId: "i1",
            status: "PAID",
            amount: 45,
            paidAmount: 45,
            dueDate: "2026-11-10",
          },
        }),
      });
    });
    render(<BoltenAccrualPanel />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Conciliar competência" }),
    );

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(JSON.parse(post?.[1].body)).toEqual({
        action: "reconcile",
        competence: "2026-10",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Competência conciliada",
    );
  });

  it("erro do servidor na conciliação é mostrado sem perder a tela", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? {
            ok: false,
            status: 409,
            json: async () => ({
              error:
                "Marque a conta a pagar da Bolten como paga no Financeiro antes de conciliar.",
            }),
          }
        : ok({ report: report({ canReconcile: true }) }),
    );
    render(<BoltenAccrualPanel />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Conciliar competência" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Marque a conta a pagar",
    );
    expect(screen.getByText("Loja Alfa")).toBeInTheDocument();
  });

  it("trocar a competência busca a escolhida", async () => {
    fetchMock.mockResolvedValue(ok({ report: report() }));
    render(<BoltenAccrualPanel />);
    await screen.findByText("Fechado (previsto congelado)");
    fireEvent.change(screen.getByLabelText("Competência"), {
      target: { value: "2026-11" },
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("competence=2026-11"),
        ),
      ).toBe(true),
    );
  });

  it("sem dados na competência", async () => {
    fetchMock.mockResolvedValue(
      ok({
        report: report({
          status: "EM_ANDAMENTO",
          lines: [],
          payable: null,
          summary: {
            forecastBRL: 0,
            realBRL: null,
            differenceBRL: null,
            differencePercent: null,
          },
        }),
      }),
    );
    render(<BoltenAccrualPanel />);
    expect(
      await screen.findByText("Sem custo Bolten nesta competência."),
    ).toBeInTheDocument();
  });

  it("sem permissão não renderiza; erro de carga avisa", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    const { container } = render(<BoltenAccrualPanel />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());

    cleanup();
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });
    render(<BoltenAccrualPanel />);
    expect(
      await screen.findByText(/Não foi possível carregar a apuração/),
    ).toBeInTheDocument();
  });
});
