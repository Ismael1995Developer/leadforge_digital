// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { ProposalPreview } from "./ProposalPreview";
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
    shareToken: null,
    title: "Proposta de teste",
    items,
    discount: null,
    billingCadence: null,
    total,
    status: "DRAFT",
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

afterEach(() => {
  cleanup();
});

describe("ProposalPreview — múltiplos itens (Fase 9)", () => {
  it("proposta com 3 itens mostra os 3 no preview (nunca só o primeiro)", () => {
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
        refId: "social-media",
        name: "Social Media",
        price: 600,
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
      <ProposalPreview
        proposal={baseProposal(items, 1300)}
        company={COMPANY}
      />,
    );

    expect(screen.getByText("Serviços inclusos")).toBeInTheDocument();
    expect(screen.getByText("Gestão Meta Ads")).toBeInTheDocument();
    expect(screen.getByText("Social Media")).toBeInTheDocument();
    expect(screen.getByText("Setup")).toBeInTheDocument();

    // Resumo do investimento: recorrente (1300), avulso (400), total inicial (1700).
    const summary = screen.getByText("Resumo do investimento").parentElement!;
    expect(
      within(summary).getByText(/R\$\s?1\.300,00\/mês/),
    ).toBeInTheDocument();
    expect(within(summary).getByText(/R\$\s?400,00/)).toBeInTheDocument();
    expect(within(summary).getByText(/R\$\s?1\.700,00/)).toBeInTheDocument();
  });

  it("proposta com 1 item mantém o card de solução única (sem regressão visual)", () => {
    const items: ProposalItem[] = [
      {
        kind: "service",
        refId: "meta-ads",
        name: "Gestão Meta Ads",
        price: 700,
        billingType: "RECURRING",
        description: "Gestão de tráfego pago",
      },
    ];
    render(
      <ProposalPreview proposal={baseProposal(items, 700)} company={COMPANY} />,
    );

    expect(screen.getByText("Nossa solução recomendada")).toBeInTheDocument();
    expect(screen.queryByText("Serviços inclusos")).not.toBeInTheDocument();
    expect(
      screen.getAllByText("Gestão Meta Ads").length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("recorrente + avulso: valor recorrente e valor de implantação/avulso aparecem separados, nunca somados escondidos", () => {
    const items: ProposalItem[] = [
      {
        kind: "combo",
        refId: "combo-1",
        name: "Combo Presença Digital",
        price: 1000,
        billingType: "RECURRING",
        setupPrice: 300,
      },
      {
        kind: "service",
        refId: "extra",
        name: "Consultoria avulsa",
        price: 150,
        billingType: "ONE_TIME",
      },
    ];
    render(
      <ProposalPreview
        proposal={baseProposal(items, 1000)}
        company={COMPANY}
      />,
    );

    const summary = screen.getByText("Resumo do investimento").parentElement!;
    // 1000 recorrente (só o combo); 300 (setup do combo) + 150 (avulso) = 450.
    expect(
      within(summary).getByText(/R\$\s?1\.000,00\/mês/),
    ).toBeInTheDocument();
    expect(within(summary).getByText(/R\$\s?450,00/)).toBeInTheDocument();
  });

  it("Proposal v2 mostra vigência, cadência independente, M1/M2/M3 e só métodos habilitados", () => {
    const proposal: ProposalDTO = {
      ...baseProposal(
        [
          {
            kind: "service",
            refId: "recurring",
            name: "Recorrente",
            price: 330,
            billingType: "RECURRING",
          },
          {
            kind: "service",
            refId: "setup",
            name: "Setup",
            price: 900,
            billingType: "ONE_TIME",
          },
        ],
        330,
      ),
      billingPlanVersion: 2,
      contractTermMonths: 3,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 3,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: {
        version: 2,
        paymentMethods: {
          pix: { enabled: true, discountBps: 500 },
          creditCard: { enabled: true, maxInstallments: 6 },
          boleto: { enabled: false },
        },
      },
    };
    render(<ProposalPreview proposal={proposal} company={COMPANY} />);

    expect(screen.getByText("Plano previsto do contrato")).toBeInTheDocument();
    expect(screen.getByText("3 meses")).toBeInTheDocument();
    expect(screen.getByText("Mensal")).toBeInTheDocument();
    expect(screen.getAllByText("R$ 630,00")).toHaveLength(3);
    expect(screen.getByText("R$ 1.890,00")).toBeInTheDocument();
    expect(screen.getByText("Pix (5% de desconto)")).toBeInTheDocument();
    expect(screen.getByText("Cartão de crédito (até 6x)")).toBeInTheDocument();
    expect(screen.queryByText("Boleto")).not.toBeInTheDocument();
    // Desconto Pix ativo no snapshot: a linha promocional aparece (valor do snapshot).
    expect(screen.getByText(/Pix: R\$\s?\d/)).toBeInTheDocument();
    expect(screen.getByText(/5% off/)).toBeInTheDocument();
  });
});
