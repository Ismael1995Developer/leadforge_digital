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
import { ConsolidationPanel } from "./ConsolidationPanel";

const fetchMock = vi.fn();
const json = (body: unknown, ok = true, status = 200) =>
  Promise.resolve({ ok, status, json: async () => body });
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(String((init as RequestInit).body)),
    }));

const CANDIDATES = [
  {
    invoiceId: "inv-sep",
    amountCents: 9500,
    dueDate: "2026-10-20T12:00:00.000Z",
    ineligibleReason: null,
  },
  {
    invoiceId: "inv-oct",
    amountCents: 14250,
    dueDate: "2026-11-20T12:00:00.000Z",
    ineligibleReason: null,
  },
  {
    invoiceId: "inv-partial",
    amountCents: 5000,
    dueDate: "2026-11-25T12:00:00.000Z",
    ineligibleReason: "PARTIALLY_PAID",
  },
];

function consolidation(status: string, extra: Record<string, unknown> = {}) {
  return {
    id: "c1",
    clientId: "cl1",
    status,
    sourceInvoiceIds: ["inv-sep", "inv-oct"],
    totalCents: 23750,
    dueDate: "2026-12-15T12:00:00.000Z",
    resultInvoiceId: null,
    createdAt: "2026-11-01T12:00:00.000Z",
    decidedAt: null,
    executedAt: null,
    revertedAt: null,
    expiredReason: null,
    snapshot: { clientId: "cl1", invoices: [], totalCents: 23750 },
    ...extra,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConsolidationPanel", () => {
  it("propõe só com ids e vencimento — nenhum valor sai da tela", async () => {
    fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ consolidation: consolidation("PENDING_APPROVAL") }, true, 201)
        : json({ items: [], candidates: CANDIDATES }),
    );
    const flash = vi.fn();
    render(<ConsolidationPanel clientId="cl1" flash={flash} />);
    await screen.findByText(/pagamento parcial \(fora desta fase\)/);

    // A fatura com parcial não pode ser marcada.
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes[2]).toBeDisabled();
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.change(
      screen.getByLabelText(/Vencimento da fatura consolidada/),
      {
        target: { value: "2026-12-15" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Propor consolidação/ }),
    );

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toEqual({
      mode: "propose",
      clientId: "cl1",
      sourceInvoiceIds: ["inv-sep", "inv-oct"],
      dueDate: "2026-12-15",
    });
  });

  it("aprovar e emitir são ações separadas, em estados diferentes", async () => {
    fetchMock.mockImplementation(() =>
      json({ items: [consolidation("PENDING_APPROVAL")], candidates: [] }),
    );
    render(<ConsolidationPanel clientId="cl1" flash={vi.fn()} />);
    await screen.findByRole("button", { name: "Aprovar" });
    expect(
      screen.queryByRole("button", { name: /Emitir fatura consolidada/ }),
    ).toBeNull();
    cleanup();

    fetchMock.mockImplementation(() =>
      json({ items: [consolidation("APPROVED")], candidates: [] }),
    );
    render(<ConsolidationPanel clientId="cl1" flash={vi.fn()} />);
    await screen.findByRole("button", { name: /Emitir fatura consolidada/ });
    expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
  });

  it("emitir envia só a ação; proposta expirada mostra o motivo e não oferece emissão", async () => {
    fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ outcome: "EXECUTED" })
        : json({ items: [consolidation("APPROVED")], candidates: [] }),
    );
    render(<ConsolidationPanel clientId="cl1" flash={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Emitir fatura consolidada/ }),
    );
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: "/api/painel/financeiro/consolidacoes/c1",
      body: { action: "execute" },
    });
    cleanup();

    fetchMock.mockImplementation(() =>
      json({
        items: [
          consolidation("EXPIRED", {
            expiredReason: "O estado financeiro das faturas mudou.",
          }),
        ],
        candidates: [],
      }),
    );
    render(<ConsolidationPanel clientId="cl1" flash={vi.fn()} />);
    await screen.findByText(/estado financeiro das faturas mudou/);
    expect(
      screen.queryByRole("button", { name: /Emitir fatura consolidada/ }),
    ).toBeNull();
  });
});
