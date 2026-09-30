// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ProposalResponse } from "./ProposalResponse";
import type { ProposalDTO, ProposalItem } from "@/lib/propostas/types";
import type { CompanyInfoDTO } from "@/lib/empresa/types";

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
