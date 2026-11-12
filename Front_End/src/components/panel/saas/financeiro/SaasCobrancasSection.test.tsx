// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SaasCobrancasSection } from "./SaasCobrancasSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ledger = {
  mode: "sandbox",
  provider: "mercadopago",
  windowDays: 30,
  collectedCents: 30000,
  paidCharges: 10,
  refundedCents: 3000,
  netCents: 27000,
  chargebacks: 0,
  rejectedAttempts: 1,
  refundsAwaitingAction: 2,
  externalRefunds: 1,
  openReconciliation: 0,
  recent: [
    {
      chargeId: "c1",
      organizationName: "Oficina Alfa",
      amountCents: 3000,
      status: "paid",
      paidAt: null,
    },
  ],
};

const row = (over: Record<string, unknown>) => ({
  id: "ref_00000001",
  chargeId: "c1",
  organizationId: "o1",
  organizationName: "Oficina Alfa",
  amountCents: 3000,
  status: "requested",
  withinWithdrawal: false,
  requestedByKind: "holder",
  reason: "Quero desistir do plano",
  decisionNote: null,
  failureCode: null,
  createdAt: "2026-11-12T10:00:00.000Z",
  decidedAt: null,
  ...over,
});

function stub(
  rows: unknown[],
  post: { status: number; body?: unknown } = {
    status: 200,
    body: { ok: true },
  },
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return {
        ok: post.status < 400,
        status: post.status,
        json: async () => post.body ?? {},
      };
    }
    if (String(url).endsWith("/cobrancas")) {
      return { ok: true, status: 200, json: async () => ledger };
    }
    return { ok: true, status: 200, json: async () => ({ refunds: rows }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("SaasCobrancasSection", () => {
  it("mostra o selo de teste, os totais e a nota fiscal externa", async () => {
    stub([]);
    render(<SaasCobrancasSection />);
    expect(await screen.findByText("Teste (sandbox)")).toBeInTheDocument();
    expect(screen.getByText("Líquido")).toBeInTheDocument();
    expect(
      screen.getByText(/nota\s+fiscal é emitida fora do sistema/),
    ).toBeInTheDocument();
    expect(screen.getByText(/estornadas direto no/)).toBeInTheDocument();
    expect(screen.getByText("Nenhum pedido de estorno.")).toBeInTheDocument();
  });

  it("dentro da janela de 7 dias não oferece Negar", async () => {
    stub([row({ withinWithdrawal: true })]);
    render(<SaasCobrancasSection />);
    expect(
      await screen.findByRole("button", { name: "Aprovar" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Negar" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Direito de arrependimento/)).toBeInTheDocument();
  });

  it("aprovar pede confirmação que nomeia a organização e a justificativa", async () => {
    const fetchMock = stub([row({})]);
    render(<SaasCobrancasSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Aprovar" }));
    expect(screen.getByText(/Você autoriza devolver/)).toHaveTextContent(
      "Oficina Alfa",
    );
    const confirmar = screen.getByRole("button", { name: "Confirmar" });
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Justificativa/), {
      target: { value: "Fora do prazo, mas houve falha de serviço" },
    });
    fireEvent.click(confirmar);
    expect(await screen.findByText(/Pedido aprovado/)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    )!;
    expect(String(post[0])).toContain("/reembolsos/ref_00000001/decidir");
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      decision: "approve",
      note: "Fora do prazo, mas houve falha de serviço",
    });
  });

  it("estorno aprovado oferece executar; falha do provedor explica sem cobrar em dobro", async () => {
    stub([row({ status: "approved" })], {
      status: 200,
      body: { ok: false, outcome: "failed", failureCode: "PROVIDER_ERROR" },
    });
    render(<SaasCobrancasSection />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Executar estorno" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nada foi cobrado em dobro",
    );
  });

  it("erro ao carregar permite tentar de novo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 })),
    );
    render(<SaasCobrancasSection />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar",
    );
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
