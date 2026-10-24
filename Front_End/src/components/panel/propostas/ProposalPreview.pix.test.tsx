// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ProposalPreview } from "./ProposalPreview";
import type { ProposalDTO, ProposalItem } from "@backend/lib/propostas/types";
import type { CommercialTermsV2 } from "@backend/lib/propostas/commercial-terms";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";

const COMPANY: CompanyInfoDTO = {
  phone: "(11) 99999-9999",
  email: "contato@leadforge.digital",
  location: "São Paulo/SP",
  legalName: "LeadForge Digital LTDA",
  cpfCnpj: "00.000.000/0001-00",
  fullAddress: "Rua Exemplo, 123",
};

const ITEMS: ProposalItem[] = [
  {
    kind: "service",
    refId: "svc",
    name: "Serviço de R$ 50",
    price: 50,
    billingType: "ONE_TIME",
  },
];

function proposal(
  snapshot: CommercialTermsV2 | null,
  extra: Partial<ProposalDTO> = {},
): ProposalDTO {
  return {
    id: "prop-1",
    tenantId: "leadforge",
    space: "marketing",
    clientId: null,
    dealId: null,
    shareToken: null,
    title: "Proposta de teste",
    items: ITEMS,
    discount: null,
    billingCadence: null,
    total: 50,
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
    ...(snapshot
      ? {
          billingPlanVersion: 2,
          contractTermMonths: 3,
          recurringCadenceMonths: 1,
          setupInstallmentCount: 1,
          setupInstallmentCadenceMonths: 1,
          commercialTermsSnapshot: snapshot,
        }
      : {}),
    ...extra,
  };
}

const terms = (pix: {
  discountBps: number;
  discountEnabled?: boolean;
}): CommercialTermsV2 => ({
  version: 2,
  paymentMethods: {
    pix: { enabled: true, ...pix },
    creditCard: { enabled: true, maxInstallments: 12 },
    boleto: { enabled: true },
  },
});

afterEach(cleanup);

describe("ProposalPreview (proposta pública, painel e PDF) — desconto Pix", () => {
  it("10–11. flag desligada com bps residual: nenhuma linha/badge/economia de Pix promocional", () => {
    render(
      <ProposalPreview
        proposal={proposal(terms({ discountEnabled: false, discountBps: 500 }))}
        company={COMPANY}
      />,
    );
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$\s?47,50/)).not.toBeInTheDocument();
    expect(screen.queryByText(/de desconto\)/)).not.toBeInTheDocument();
    expect(screen.getByText("Pix")).toBeInTheDocument(); // método, sem desconto
  });

  it("proposta v1 (sem configuração): o R$ 47,50 (5% off) fixo NÃO aparece mais", () => {
    render(<ProposalPreview proposal={proposal(null)} company={COMPANY} />);
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$\s?47,50/)).not.toBeInTheDocument();
  });

  it("flag ligada + 500 bps: mostra Pix: R$ 47,50 (5% off)", () => {
    render(
      <ProposalPreview
        proposal={proposal(terms({ discountEnabled: true, discountBps: 500 }))}
        company={COMPANY}
      />,
    );
    expect(screen.getByText(/Pix: R\$\s?47,50/)).toBeInTheDocument();
    expect(screen.getByText(/5% off/)).toBeInTheDocument();
  });

  it("flag ligada com bps 0: nada de desconto", () => {
    render(
      <ProposalPreview
        proposal={proposal(terms({ discountEnabled: true, discountBps: 0 }))}
        company={COMPANY}
      />,
    );
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument();
  });
});
