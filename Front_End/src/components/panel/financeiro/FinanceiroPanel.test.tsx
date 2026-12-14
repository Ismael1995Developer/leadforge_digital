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
import { FinanceiroPanel } from "./FinanceiroPanel";
import { SPACES } from "@backend/lib/spaces/config";
import type { FinanceStats, InvoiceDTO } from "@backend/lib/financeiro/types";

let fetchMock: ReturnType<typeof vi.fn>;

function stats(over: Partial<FinanceStats> = {}): FinanceStats {
  return {
    partial: false,
    aReceber: 7000,
    recebido: 0,
    aPagar: 300,
    pago: 100,
    emAtrasoCount: 0,
    emAtrasoTotal: 0,
    saldoPrevisto: 6700,
    saldoCaixa: 612.1,
    lucroPeriodo: 0,
    lucroAcumulado: null,
    categoriasSeparadas: [
      { category: "Dívida", aPagar: 1000, pago: 200, aReceber: 0, recebido: 0 },
      {
        category: "Investimentos",
        aPagar: 0,
        pago: 500,
        aReceber: 0,
        recebido: 0,
      },
    ],
    totalPago: 800,
    totalAPagar: 1300,
    planejamentoMes: null,
    ...over,
  };
}

const DIVIDA = {
  id: "inv-1",
  type: "PAYABLE",
  description: "Dívida negativada – Banco X",
  amount: 702.13,
  dueDate: "2026-10-23",
  status: "CANCELLED",
  category: "Dívida",
  paidAmount: null,
  partial: false,
  remainingAmount: 0,
  overdue: false,
  recurring: false,
  lineType: null,
} as unknown as InvoiceDTO;

function respond(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: async () => body });
}

function mockApi(canDelete: boolean, over: Partial<FinanceStats> = {}) {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return respond({ ok: true });
    if (String(url).startsWith("/api/painel/financeiro?")) {
      return respond({ invoices: [DIVIDA], stats: stats(over), canDelete });
    }
    return respond({});
  });
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(() => {
  // Só o relógio: os timers reais seguem para o `waitFor`.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 9, 12, 0, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("FinanceiroPanel — Financeiro Pessoal", () => {
  it("abre filtrado no mês e no ano atuais e já busca esse período", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("month=10");
    expect(url).toContain("year=2026");
    expect(screen.getByDisplayValue("Outubro")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026")).toBeInTheDocument();
  });

  const anos = () =>
    Array.from(
      screen.getByLabelText<HTMLSelectElement>("Ano").options,
      (o) => o.value,
    ).filter(Boolean);

  it("oferece 4 anos para trás e 2 à frente, mesmo só com lançamentos do ano atual", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);
    await screen.findByText(DIVIDA.description);
    expect(anos()).toEqual([
      "2022",
      "2023",
      "2024",
      "2025",
      "2026",
      "2027",
      "2028",
    ]);

    fireEvent.change(screen.getByLabelText("Ano"), {
      target: { value: "2028" },
    });
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("year=2028"),
    );
  });

  it("na virada do ano a lista avança sozinha", async () => {
    vi.setSystemTime(new Date(2027, 0, 1, 12, 0, 0));
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(anos().at(-1)).toBe("2029");
    expect(screen.getByLabelText("Ano")).toHaveValue("2027");
  });

  it("Dívidas, Investimentos e Total pago do mês ficam em cartões próprios, por último", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);

    await screen.findByText("Total pago no mês");
    const labels = Array.from(
      document.querySelectorAll("p.text-xs.text-navy-100\\/50"),
    ).map((p) => p.textContent);
    expect(labels.slice(-3)).toEqual([
      "Dívidas",
      "Investimentos",
      "Total pago no mês",
    ]);
    const norm = (s: string | null | undefined) =>
      (s ?? "").replace(/\s/g, " ");
    // "Investimentos" também é opção do filtro de categoria: busca só o rótulo
    // do cartão.
    const card = (label: string) =>
      norm(
        screen.getByText(label, { selector: "p" }).parentElement?.textContent,
      );
    expect(card("Dívidas")).toContain("R$ 1.200,00");
    expect(card("Dívidas")).toContain("Pago R$ 200,00 · A pagar R$ 1.000,00");
    expect(card("Investimentos")).toContain("R$ 500,00");
    expect(card("Total pago no mês")).toContain("R$ 800,00");
    expect(card("Total pago no mês")).toContain(
      "Inclui dívidas e investimentos",
    );
  });

  it("no lugar de Saldo previsto mostra Falta pagar no mês (com dívidas e investimentos) e não mostra Saldo de caixa", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);

    const rotulo = await screen.findByText("Falta pagar no mês");
    const cartao = (rotulo.parentElement?.textContent ?? "").replace(
      /\s/g,
      " ",
    );
    expect(cartao).toContain("R$ 1.300,00");
    expect(cartao).toContain("Inclui dívidas e investimentos");
    expect(screen.queryByText("Saldo previsto")).not.toBeInTheDocument();
    expect(screen.queryByText("Saldo de caixa")).not.toBeInTheDocument();
  });

  it("com planejamento do mês: Falta pagar cita os orçamentos e Planejamento e Saldo em caixa do mês vêm por último (Feature-008)", async () => {
    mockApi(false, {
      totalAPagar: 3586.68,
      planejamentoMes: {
        orcamentoRestante: 1636.68,
        planejado: 4140,
        receitas: 10500,
        sobra: -60.5,
      },
    });
    render(<FinanceiroPanel space={SPACES.particular} />);

    await screen.findByText("Planejamento do mês");
    const labels = Array.from(
      document.querySelectorAll("p.text-xs.text-navy-100\\/50"),
    ).map((p) => p.textContent);
    expect(labels.slice(-3)).toEqual([
      "Total pago no mês",
      "Planejamento do mês",
      "Saldo em caixa do mês",
    ]);
    const card = (label: string) =>
      (
        screen.getByText(label, { selector: "p" }).parentElement?.textContent ??
        ""
      ).replace(/\s/g, " ");
    expect(card("Falta pagar no mês")).toContain("R$ 3.586,68");
    expect(card("Falta pagar no mês")).toContain(
      "Inclui dívidas, investimentos e o saldo dos orçamentos",
    );
    expect(card("Planejamento do mês")).toContain("R$ 4.140,00");
    expect(card("Saldo em caixa do mês")).toContain("-R$ 60,50");
    expect(card("Saldo em caixa do mês")).toContain(
      "Receitas R$ 10.500,00 − planejamento",
    );
    // Valor negativo em vermelho.
    expect(
      screen.getByText("Saldo em caixa do mês", { selector: "p" }).parentElement
        ?.innerHTML,
    ).toContain("text-red-300");
  });

  it("sem planejamento (sem mês selecionado) não há os cards novos", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);
    await screen.findByText("Total pago no mês");
    expect(screen.queryByText("Planejamento do mês")).not.toBeInTheDocument();
    expect(screen.queryByText("Saldo em caixa do mês")).not.toBeInTheDocument();
  });

  it("espaço de empresa (sem Dívida/Investimentos) continua com Saldo previsto e Saldo de caixa", async () => {
    fetchMock = vi.fn((url: string) =>
      String(url).startsWith("/api/painel/financeiro?")
        ? respond({
            invoices: [],
            stats: stats({ categoriasSeparadas: [], totalAPagar: 300 }),
            canDelete: false,
          })
        : respond({}),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<FinanceiroPanel space={SPACES.marketing} />);

    // "Saldo previsto" aparece já na primeira renderização (valor 0); o
    // "Saldo de caixa" só depois que as estatísticas chegam. Esperar o segundo
    // evita a corrida com o fetch (Bug-024).
    expect(await screen.findByText("Saldo de caixa")).toBeInTheDocument();
    expect(screen.getByText("Saldo previsto")).toBeInTheDocument();
    expect(screen.queryByText(/Falta pagar/)).not.toBeInTheDocument();
  });

  it("Saldo de caixa só aparece depois das estatísticas; Saldo previsto não depende delas (Bug-024)", async () => {
    // Resposta controlada à mão: nada depende da velocidade da máquina.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock = vi.fn((url: string) =>
      String(url).startsWith("/api/painel/financeiro?")
        ? gate.then(() =>
            respond({
              invoices: [],
              stats: stats({ categoriasSeparadas: [], totalAPagar: 300 }),
              canDelete: false,
            }),
          )
        : respond({}),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<FinanceiroPanel space={SPACES.marketing} />);

    expect(await screen.findByText("Saldo previsto")).toBeInTheDocument();
    expect(screen.queryByText("Saldo de caixa")).not.toBeInTheDocument();

    release();
    expect(await screen.findByText("Saldo de caixa")).toBeInTheDocument();
  });

  it("quem pode excluir vê Excluir, confirma e o lançamento sai pelo DELETE", async () => {
    mockApi(true);
    render(<FinanceiroPanel space={SPACES.particular} />);

    fireEvent.click(await screen.findByText(DIVIDA.description));
    // Cancelado não oferece cancelar de novo, mas pode ser excluído.
    expect(screen.queryByText("Cancelar com motivo")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "deixa de contar nos indicadores",
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/painel/financeiro/${DIVIDA.id}`,
        { method: "DELETE" },
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("Editar lançamento")).not.toBeInTheDocument(),
    );
  });

  it("sem permissão de exclusão o botão não aparece", async () => {
    mockApi(false);
    render(<FinanceiroPanel space={SPACES.particular} />);

    fireEvent.click(await screen.findByText(DIVIDA.description));
    expect(screen.getByText("Editar lançamento")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Excluir" }),
    ).not.toBeInTheDocument();
  });
});
