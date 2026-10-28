// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { ProposalResponse } from "./ProposalResponse";
import type { ProposalDTO, ProposalItem } from "@backend/lib/propostas/types";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";

const COMPANY: CompanyInfoDTO = {
  phone: "(11) 99999-9999",
  email: "contato@leadforge.digital",
  location: "São Paulo/SP",
  legalName: "LeadForge Digital LTDA",
  cpfCnpj: "00.000.000/0001-00",
  fullAddress: "Rua Exemplo, 123",
};

function baseProposal(items: ProposalItem[], total: number): ProposalDTO {
  return {
    id: "prop-1",
    tenantId: "leadforge",
    space: "marketing",
    clientId: null,
    dealId: null,
    shareToken: "token-1",
    title: "Proposta de teste",
    items,
    discount: null,
    billingCadence: null,
    total,
    status: "SENT",
    validUntil: null,
    notes: null,
    calculationSnapshot: null,
    requiresApproval: false,
    approvedById: null,
    approvedAt: null,
    version: 1,
    acceptedAt: null,
    acceptedIp: null,
    acceptedUserAgent: null,
    acceptedVersion: null,
    paymentMethod: null,
    realizedHours: null,
    realizedCost: null,
    isCurrent: false,
    createdById: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ProposalResponse — resumo antes do aceite (Fase 9)", () => {
  it("proposta recorrente + avulso: mostra a cobrança extra de implantação/avulso no rodapé", () => {
    const items: ProposalItem[] = [
      {
        kind: "service",
        refId: "meta-ads",
        name: "Gestão Meta Ads",
        price: 700,
        billingType: "RECURRING",
      },
      {
        kind: "service",
        refId: "setup",
        name: "Setup",
        price: 400,
        billingType: "ONE_TIME",
      },
    ];
    render(
      <ProposalResponse
        proposal={baseProposal(items, 700)}
        company={COMPANY}
        token="token-1"
      />,
    );

    expect(
      screen.getByText(/\+ R\$\s?400,00 de implanta[cç][aã]o\/avulso/),
    ).toBeInTheDocument();
  });

  it("proposta vencida: explica a data de validade e não oferece aceite", () => {
    const proposal = {
      ...baseProposal([], 700),
      status: "EXPIRED" as const,
      validUntil: "2026-09-30T00:00:00.000Z",
    };
    render(
      <ProposalResponse
        proposal={proposal}
        company={COMPANY}
        token="token-1"
      />,
    );

    expect(screen.getByText("Proposta expirada")).toBeInTheDocument();
    expect(
      screen.getByText(
        /era válida até 30\/09\/2026 e o prazo de validade expirou/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /aceitar/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /recusar/i })).toBeNull();
  });

  it("proposta 100% recorrente (sem avulso): não mostra a linha extra", () => {
    const items: ProposalItem[] = [
      {
        kind: "service",
        refId: "meta-ads",
        name: "Gestão Meta Ads",
        price: 700,
        billingType: "RECURRING",
      },
    ];
    render(
      <ProposalResponse
        proposal={baseProposal(items, 700)}
        company={COMPANY}
        token="token-1"
      />,
    );

    expect(
      screen.queryByText(/de implanta[cç][aã]o\/avulso/),
    ).not.toBeInTheDocument();
  });
});

describe("ProposalResponse — aceite sem cobrança (reparo por POST, GET só leitura)", () => {
  const items: ProposalItem[] = [
    {
      kind: "service",
      refId: "site",
      name: "Site",
      price: 900,
      billingType: "ONE_TIME",
    },
  ];
  const TOKEN = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

  it("needsRepair: repete o aceite (POST idempotente) e mostra o botão de pagamento, sem redirecionar sozinho", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "ACCEPTED",
        next: { kind: "PAYMENT", url: `/cobranca/${TOKEN}` },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ProposalResponse
        proposal={{ ...baseProposal(items, 900), status: "ACCEPTED" }}
        company={COMPANY}
        token="token-1"
        needsRepair
      />,
    );
    const link = await screen.findByRole("link", {
      name: "Ir para o pagamento",
    });
    expect(link).toHaveAttribute("href", `/cobranca/${TOKEN}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/public/propostas/token-1/responder",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: "ACCEPT",
      version: 1,
    });
  });

  it("sem needsRepair: nenhuma requisição é feita ao abrir a página (leitura pura)", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ProposalResponse
        proposal={{ ...baseProposal(items, 900), status: "ACCEPTED" }}
        company={COMPANY}
        token="token-1"
        initialNext={{ kind: "PAYMENT", url: `/cobranca/${TOKEN}` }}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Ir para o pagamento" }),
      ).toBeInTheDocument(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ProposalResponse — desconto Pix só com a configuração explícita ativa", () => {
  const items: ProposalItem[] = [
    {
      kind: "service",
      refId: "svc",
      name: "Serviço de R$ 50",
      price: 50,
      billingType: "ONE_TIME",
    },
  ];
  const v2 = (pix: { discountBps: number; discountEnabled?: boolean }) => ({
    ...baseProposal(items, 50),
    billingPlanVersion: 2,
    contractTermMonths: 3,
    recurringCadenceMonths: 1,
    setupInstallmentCount: 1,
    setupInstallmentCadenceMonths: 1,
    commercialTermsSnapshot: {
      version: 2 as const,
      paymentMethods: {
        pix: { enabled: true, ...pix },
        creditCard: { enabled: true, maxInstallments: 12 },
        boleto: { enabled: true },
      },
    },
  });

  it("flag desligada (bps residual): sem 'de desconto' no método e sem valor promocional", () => {
    render(
      <ProposalResponse
        proposal={v2({ discountEnabled: false, discountBps: 500 })}
        company={COMPANY}
        token="token-1"
      />,
    );
    expect(screen.queryByText(/de desconto/)).not.toBeInTheDocument();
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument();
    expect(screen.queryByText(/47,50/)).not.toBeInTheDocument();
  });

  it("proposta v1: nenhum desconto Pix anunciado", () => {
    render(
      <ProposalResponse
        proposal={baseProposal(items, 50)}
        company={COMPANY}
        token="token-1"
      />,
    );
    expect(screen.queryByText(/5% de desconto/)).not.toBeInTheDocument();
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument();
    expect(screen.queryByText(/47,50/)).not.toBeInTheDocument();
  });

  it("flag ligada + 500 bps: o método Pix anuncia 5% de desconto", () => {
    render(
      <ProposalResponse
        proposal={v2({ discountEnabled: true, discountBps: 500 })}
        company={COMPANY}
        token="token-1"
      />,
    );
    expect(screen.getAllByText(/5% de desconto/).length).toBeGreaterThan(0);
  });
});

describe("ProposalResponse — boleto habilitado aparece como forma de pagamento", () => {
  const items: ProposalItem[] = [
    {
      kind: "service",
      refId: "svc",
      name: "Serviço de R$ 50",
      price: 50,
      billingType: "ONE_TIME",
    },
  ];
  const v2 = (methods: { pix: boolean; card: boolean; boleto: boolean }) => ({
    ...baseProposal(items, 50),
    billingPlanVersion: 2,
    contractTermMonths: 3,
    recurringCadenceMonths: 1,
    setupInstallmentCount: 1,
    setupInstallmentCadenceMonths: 1,
    commercialTermsSnapshot: {
      version: 2 as const,
      paymentMethods: {
        pix: { enabled: methods.pix, discountBps: 0 },
        creditCard: { enabled: methods.card, maxInstallments: 12 },
        boleto: { enabled: methods.boleto },
      },
    },
  });

  it("Pix + cartão + boleto habilitados: o botão Boleto aparece", () => {
    render(
      <ProposalResponse
        proposal={v2({ pix: true, card: true, boleto: true })}
        company={COMPANY}
        token="token-1"
      />,
    );
    expect(
      screen.getByRole("button", { name: /^Boleto$/ }),
    ).toBeInTheDocument();
  });

  it("só boleto habilitado: o botão Boleto aparece", () => {
    render(
      <ProposalResponse
        proposal={v2({ pix: false, card: false, boleto: true })}
        company={COMPANY}
        token="token-1"
      />,
    );
    expect(
      screen.getByRole("button", { name: /^Boleto$/ }),
    ).toBeInTheDocument();
  });
});
