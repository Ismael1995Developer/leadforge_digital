// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PagamentosRecibos } from "./PagamentosRecibos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockApi(body: unknown, ok = true) {
  const fetchMock = vi.fn(async () => ({ ok, json: async () => body }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const item = (over: Record<string, unknown> = {}) => ({
  chargeId: "chg_abcdefgh1",
  paidAt: "2026-11-10T15:00:00.000Z",
  amountCents: 38900,
  planLabel: "Premium",
  cycle: "monthly",
  periodStart: "2026-11-10T15:00:00.000Z",
  periodEnd: "2026-12-10T15:00:00.000Z",
  status: { kind: "paid" },
  receiptNumber: null,
  ...over,
});

describe("PagamentosRecibos", () => {
  it("lista o pagamento com valor, situação e o link do PDF da própria cobrança", async () => {
    const fetchMock = mockApi({ items: [item()] });
    render(<PagamentosRecibos product="erp_juridico" />);
    expect(await screen.findByText(/Premium · mensal/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?389,00/)).toBeInTheDocument();
    expect(screen.getByText("Pago")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Baixar recibo/ });
    expect(link).toHaveAttribute("href", "/api/saas/recibos/chg_abcdefgh1/pdf");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/saas/recibos?produto=erp_juridico",
      { cache: "no-store" },
    );
    expect(screen.getByText(/Não é nota fiscal/)).toBeInTheDocument();
  });

  it("marca estorno total e parcial", async () => {
    mockApi({
      items: [
        item({
          chargeId: "chg_estorno01",
          status: { kind: "refunded", refundedCents: 38900 },
        }),
        item({
          chargeId: "chg_parcial001",
          status: { kind: "partially_refunded", refundedCents: 1000 },
        }),
      ],
    });
    render(<PagamentosRecibos product="erp_juridico" />);
    expect(await screen.findByText("Estornado")).toBeInTheDocument();
    expect(screen.getByText("Estornado em parte")).toBeInTheDocument();
  });

  it("sem pagamentos: explica quando o recibo aparece", async () => {
    mockApi({ items: [] });
    render(<PagamentosRecibos product="leadforge_flow" />);
    expect(
      await screen.findByText(/Nenhum pagamento confirmado ainda/),
    ).toBeInTheDocument();
  });

  it("falha na consulta: avisa, sem tela branca nem dado inventado", async () => {
    mockApi({ error: "x" }, false);
    render(<PagamentosRecibos product="erp_juridico" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Não foi possível carregar/,
    );
    expect(screen.queryByText(/Baixar recibo/)).not.toBeInTheDocument();
  });

  it("mostra o carregamento antes da resposta", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    render(<PagamentosRecibos product="erp_juridico" />);
    expect(screen.getByRole("status")).toHaveTextContent(/Carregando/);
  });
});
