// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ClientRecorrenciaCard } from "./ClientRecorrenciaCard";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = {
  enabled: true,
  status: "ACTIVE",
  cadence: "MONTHLY",
  currentAmount: 197,
  nextCharge: {
    invoiceId: "i2",
    dueDate: "2026-11-23",
    amount: 197,
    overdue: false,
  },
  nextPlanned: null,
  lastPaid: {
    invoiceId: "i1",
    dueDate: "2026-10-23",
    paidAt: "2026-10-22T15:00:00.000Z",
    amount: 197,
  },
  reason: null,
  explanation: "",
};

function respond(recurrence: unknown, ok = true) {
  fetchMock.mockResolvedValue({
    ok,
    json: async () => ({ recurrence }),
  });
}

describe("ClientRecorrenciaCard", () => {
  it("ativa: periodicidade, valor, próxima cobrança e última paga", async () => {
    respond(base);
    render(<ClientRecorrenciaCard clientId="c1" />);

    expect(await screen.findByText("Ativa")).toBeInTheDocument();
    expect(screen.getByText("Mensal")).toBeInTheDocument();
    expect(screen.getByText(/23\/11\/26 · R\$\s?197,00/)).toBeInTheDocument();
    expect(screen.getByText(/22\/10\/26 · R\$\s?197,00/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/clientes/c1/recorrencia",
    );
  });

  it("pausada: mostra o motivo e a cobrança vencida em destaque", async () => {
    respond({
      ...base,
      status: "PAUSED",
      nextCharge: { ...base.nextCharge, overdue: true },
      reason: "paused_overdue",
      explanation:
        "Recorrência pausada: há cobrança vencida. Nada novo é gerado até regularizar, e os períodos em que ficou suspenso não são cobrados depois.",
    });
    render(<ClientRecorrenciaCard clientId="c1" />);

    expect(await screen.findByText("Pausada")).toBeInTheDocument();
    expect(screen.getByText(/Recorrência pausada/)).toBeInTheDocument();
  });

  it("cancelada: sem próxima cobrança, explica", async () => {
    respond({
      ...base,
      status: "CANCELLED",
      nextCharge: null,
      reason: "series_ended",
      explanation:
        "Recorrência encerrada: o cliente foi cancelado e nenhuma cobrança futura será gerada.",
    });
    render(<ClientRecorrenciaCard clientId="c1" />);

    expect(await screen.findByText("Cancelada")).toBeInTheDocument();
    expect(screen.getByText(/Recorrência encerrada/)).toBeInTheDocument();
  });

  it("próxima ainda não gerada: mostra a prevista e quando nasce", async () => {
    respond({
      ...base,
      nextCharge: null,
      nextPlanned: {
        dueDate: "2026-12-23",
        opensOn: "2026-12-16",
        amount: 197,
      },
      reason: "awaiting_window",
      explanation: "A próxima cobrança é gerada 7 dias antes do vencimento.",
    });
    render(<ClientRecorrenciaCard clientId="c1" />);

    expect(
      await screen.findByText(
        /23\/12\/26 · R\$\s?197,00 \(gerada a partir de 16\/12\/26\)/,
      ),
    ).toBeInTheDocument();
  });

  it("sem série: só a explicação (plano pontual, não iniciada, desligada)", async () => {
    respond({
      enabled: false,
      status: "NONE",
      cadence: null,
      currentAmount: null,
      nextCharge: null,
      nextPlanned: null,
      lastPaid: null,
      reason: "generation_disabled",
      explanation:
        "A geração automática de cobranças recorrentes ainda não está ativada neste ambiente.",
    });
    render(<ClientRecorrenciaCard clientId="c1" />);

    expect(await screen.findByText("Sem recorrência")).toBeInTheDocument();
    expect(screen.getByText(/ainda não está ativada/)).toBeInTheDocument();
    expect(screen.queryByText("Periodicidade")).toBeNull();
  });

  it("sem série e sem o que explicar: não renderiza nada", async () => {
    respond({
      enabled: true,
      status: "NONE",
      cadence: null,
      currentAmount: null,
      nextCharge: null,
      nextPlanned: null,
      lastPaid: null,
      reason: null,
      explanation: "",
    });
    const { container } = render(<ClientRecorrenciaCard clientId="c1" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("erro de carga não atrapalha a lista de faturas", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    const { container } = render(<ClientRecorrenciaCard clientId="c1" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
