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

function mockApi(canDelete: boolean) {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return respond({ ok: true });
    if (String(url).startsWith("/api/painel/financeiro?")) {
      return respond({ invoices: [DIVIDA], stats: stats(), canDelete });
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

    await screen.findByText("Saldo previsto");
    expect(screen.getByText("Saldo de caixa")).toBeInTheDocument();
    expect(screen.queryByText(/Falta pagar/)).not.toBeInTheDocument();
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
