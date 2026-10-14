// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { ClientFinanceiroSection } from "./ClientFinanceiroSection";

let fetchMock: ReturnType<typeof vi.fn>;

function pageWith(invoice: Record<string, unknown>) {
  return { items: [invoice], page: 1, pageSize: 20, total: 1 };
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ClientFinanceiroSection — overdue/date-only (correção pós-#296, itens 2/3, teste E/F)", () => {
  it("E) Invoice vencendo hoje (overdue=false vindo do servidor) → NUNCA mostra 'Vencida', mesmo que dueDate já tenha passado da meia-noite local", async () => {
    // Meia-noite UTC de "hoje" — em fusos atrás de UTC (ex.: Brasil), o
    // relógio local já pode estar em outro dia civil; o componente NUNCA
    // decide isso sozinho, só consome o campo `overdue` do servidor.
    const todayMidnightUtc = new Date();
    todayMidnightUtc.setUTCHours(0, 0, 0, 0);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () =>
        pageWith({
          id: "inv-1",
          status: "PENDING",
          amount: 100,
          dueDate: todayMidnightUtc.toISOString(),
          paidAt: null,
          overdue: false,
        }),
    });
    render(<ClientFinanceiroSection clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText("Pendente")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Vencida")).not.toBeInTheDocument();
  });

  it("Invoice com overdue=true (servidor) → mostra 'Vencida', mesmo que a data pareça futura numa leitura ingênua local", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () =>
        pageWith({
          id: "inv-2",
          status: "PENDING",
          amount: 50,
          dueDate: new Date().toISOString(),
          paidAt: null,
          overdue: true,
        }),
    });
    render(<ClientFinanceiroSection clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText("Vencida")).toBeInTheDocument(),
    );
  });

  it("F) dueDate à meia-noite UTC é exibido no dia certo (fmtDate em UTC) — nunca o dia anterior por causa do fuso local", async () => {
    // 2026-03-10T00:00:00.000Z — se formatado no fuso local (ex.: America/
    // Sao_Paulo, UTC-3), `toLocaleDateString` mostraria 09/03; `fmtDate`
    // (UTC-fixed) sempre mostra 10/03.
    const dueDateIso = "2026-03-10T00:00:00.000Z";
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () =>
        pageWith({
          id: "inv-3",
          status: "PENDING",
          amount: 10,
          dueDate: dueDateIso,
          paidAt: null,
          overdue: false,
        }),
    });
    render(<ClientFinanceiroSection clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText(/Vence em/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Vence em 10\/03\/26/)).toBeInTheDocument();
  });
});

describe("ClientFinanceiroSection — recorrência sem faturas (PR 4C.2)", () => {
  it("cliente sem faturas ainda mostra o card com o motivo (plano pontual / não iniciada)", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/recorrencia")
        ? {
            ok: true,
            json: async () => ({
              recurrence: {
                enabled: true,
                status: "NONE",
                cadence: null,
                currentAmount: null,
                nextCharge: null,
                nextPlanned: null,
                lastPaid: null,
                reason: "one_time",
                explanation:
                  "Plano de pagamento único: não há recorrência para este cliente.",
              },
            }),
          }
        : {
            ok: true,
            json: async () => ({ items: [], page: 1, pageSize: 20, total: 0 }),
          },
    );

    render(<ClientFinanceiroSection clientId="client-1" />);

    expect(
      await screen.findByText(/Plano de pagamento único/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma fatura registrada para este cliente."),
    ).toBeInTheDocument();
  });
});
