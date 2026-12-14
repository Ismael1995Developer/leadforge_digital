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
import { GastosVariaveisView } from "./GastosVariaveisView";
import { VARIABLE_EXPENSE_TABS } from "@backend/lib/financeiro/gastos-variaveis";

function summary(over: Record<string, unknown> = {}) {
  return {
    spent: 0,
    budget: null,
    remaining: null,
    percent: null,
    over: false,
    daysLeft: null,
    dailyLimit: null,
    weeklyLimit: null,
    ...over,
  };
}

const GASOLINA_ESTOURADA = summary({
  spent: 180,
  budget: 100,
  remaining: -80,
  percent: 180,
  over: true,
  daysLeft: 30,
  dailyLimit: 0,
  weeklyLimit: 0,
});

function body() {
  return {
    year: 2026,
    month: 11,
    aba: "gasolina",
    canDelete: true,
    space: "particular",
    tabs: VARIABLE_EXPENSE_TABS.map((t) => ({
      slug: t.slug,
      label: t.label,
      category: t.category,
      budget: {
        category: t.category,
        amount: null,
        source: null,
        inherited: false,
      },
      summary: t.slug === "gasolina" ? GASOLINA_ESTOURADA : summary(),
    })),
    invoices: [
      {
        id: "inv-1",
        type: "PAYABLE",
        description: "Posto da esquina",
        amount: 180,
        dueDate: "2026-11-01T00:00:00.000Z",
        status: "PAID",
        paymentMethod: "pix",
        category: "Gasolina",
        partial: false,
        overdue: false,
      },
    ],
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 1, 12, 0, 0));
  fetchMock = vi.fn(() =>
    Promise.resolve({ ok: true, json: async () => body() }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GastosVariaveisView", () => {
  it("abre na aba da URL, no mês atual, e mostra o que o servidor calculou", async () => {
    render(<GastosVariaveisView initialAba="gasolina" />);

    expect(await screen.findByText("Posto da esquina")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/financeiro/gastos-variaveis?aba=gasolina&month=11&year=2026",
    );
    expect(screen.getByRole("tab", { name: /Gasolina/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Pix")).toBeInTheDocument();
  });

  it("oferece 2 anos à frente do atual", async () => {
    render(<GastosVariaveisView initialAba="gasolina" />);
    await screen.findByText("Posto da esquina");
    expect(
      Array.from(
        screen.getByLabelText<HTMLSelectElement>("Ano").options,
        (o) => o.value,
      ),
    ).toEqual(["2024", "2025", "2026", "2027", "2028"]);
  });

  it("orçamento estourado: alerta, barra vermelha e marca na aba", async () => {
    render(<GastosVariaveisView initialAba="gasolina" />);

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Orçamento de Gasolina estourado em");
    expect(alerta).toHaveTextContent("R$ 80,00");
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    const aba = screen.getByRole("tab", { name: /Gasolina/ });
    expect(within(aba).getByText("(orçamento estourado)")).toBeInTheDocument();
    expect(
      within(screen.getByRole("tab", { name: /Lazer/ })).queryByText(
        "(orçamento estourado)",
      ),
    ).not.toBeInTheDocument();
  });

  it("trocar de aba busca a categoria nova e grava a aba na URL", async () => {
    render(<GastosVariaveisView />);
    await screen.findByText("Posto da esquina");

    fireEvent.click(screen.getByRole("tab", { name: /Lanches/ }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/financeiro/gastos-variaveis?aba=lanches&month=11&year=2026",
      ),
    );
    expect(window.location.search).toBe("?aba=lanches");
  });

  it("Novo gasto abre o formulário já com a categoria da aba", async () => {
    render(<GastosVariaveisView initialAba="gasolina" />);
    await screen.findByText("Posto da esquina");

    fireEvent.click(screen.getByRole("button", { name: "Novo gasto" }));

    expect(screen.getByText("Novo gasto — Gasolina")).toBeInTheDocument();
    expect(screen.getByLabelText("Categoria")).toHaveValue("Gasolina");
  });

  it("fora do espaço com Gastos Variáveis mostra a recusa da API e trava as ações", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        json: async () => ({
          error: "Gastos Variáveis não existe neste espaço.",
        }),
      }),
    );
    render(<GastosVariaveisView />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gastos Variáveis não existe neste espaço.",
    );
    expect(screen.getByRole("button", { name: "Novo gasto" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ajustar orçamento" }),
    ).toBeDisabled();
  });
});
