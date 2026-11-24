// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FidelidadeCliente } from "./FidelidadeCliente";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockApi(body: unknown, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok, json: async () => body })),
  );
}

const view = (over: Record<string, unknown> = {}) => ({
  balanceCents: 0,
  programs: [
    {
      id: "p1",
      name: "Fiel de 6 meses",
      milestoneType: "PAID_RENEWALS",
      milestoneValue: 6,
      rewardType: "CREDIT_FIXED",
      rewardAmount: 1000,
      graceDays: 7,
      code: "FID-ABC1234567",
      progress: 4,
      remaining: 2,
    },
  ],
  history: [],
  ...over,
});

describe("FidelidadeCliente", () => {
  it("mostra o benefício, o progresso e a carência", async () => {
    mockApi(view());
    render(<FidelidadeCliente product="erp_juridico" />);
    expect(await screen.findByText("Fiel de 6 meses")).toBeInTheDocument();
    expect(screen.getByText(/A cada 6 renovações pagas/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?10,00 de crédito/)).toBeInTheDocument();
    expect(
      screen.getByText(/Faltam 2 para o próximo marco/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Seu código de fidelidade: FID-ABC1234567/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/7 dia\(s\) depois do pagamento/),
    ).toBeInTheDocument();
  });

  it("mostra o saldo e o histórico com o estado de cada marco", async () => {
    mockApi(
      view({
        balanceCents: 1000,
        history: [
          {
            id: "h1",
            programName: "Fiel de 6 meses",
            milestoneNumber: 1,
            status: "APPROVED",
            amountCents: 1000,
            eligibleAt: "2026-12-01T10:00:00Z",
            approvedAt: "2026-12-08T10:00:00Z",
            expiresAt: "2027-03-08T10:00:00Z",
          },
        ],
      }),
    );
    render(<FidelidadeCliente product="erp_juridico" />);
    expect(await screen.findByText(/Crédito disponível/)).toBeInTheDocument();
    expect(screen.getByText(/Concedido/)).toBeInTheDocument();
    expect(screen.getByText(/vale até/)).toBeInTheDocument();
  });

  it("sem programa e sem histórico, a seção não aparece", async () => {
    mockApi(view({ programs: [], history: [] }));
    const { container } = render(<FidelidadeCliente product="erp_juridico" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("falha ou resposta fora do contrato não mostra nada nem erro", async () => {
    mockApi({ outra: "coisa" });
    const a = render(<FidelidadeCliente product="erp_juridico" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(a.container).toBeEmptyDOMElement();
    a.unmount();
    mockApi({}, false);
    const b = render(<FidelidadeCliente product="erp_juridico" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(b.container).toBeEmptyDOMElement();
  });
});
