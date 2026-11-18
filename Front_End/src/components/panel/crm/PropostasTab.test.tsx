// @vitest-environment jsdom
/**
 * Hotfix final PR 8 (item 1/6, casos A/B): `deriveCanonicalProposal` nunca
 * elege uma Proposal REJECTED como canônica (status terminal, por
 * construção) — `isCanonical && status === 'REJECTED'` era sempre falso,
 * então o botão [Renegociar] nunca aparecia. O estado persistido correto
 * é `isCurrent`. Este teste cobre só o gate da UI; a validação
 * AUTORITATIVA (servidor) está em
 * `propostas/repository.rejected-expired.integration.test.ts` e
 * `crm/repository.recovery-window.integration.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { PropostasTab } from "./DealDetail";
import type { DealDTO } from "@backend/lib/crm/types";
import type { ProposalPanelDTO } from "@backend/lib/propostas/types";

let fetchMock: ReturnType<typeof vi.fn>;

const DEAL = { id: "deal-1" } as DealDTO;

function baseProposal(overrides: Partial<ProposalPanelDTO>): ProposalPanelDTO {
  return {
    id: "prop-1",
    tenantId: "leadforge",
    space: "marketing",
    clientId: null,
    clientEmail: null,
    dealId: "deal-1",
    shareToken: null,
    title: "Proposta de teste",
    items: [],
    discount: null,
    billingCadence: null,
    total: 1000,
    status: "REJECTED",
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
    ...overrides,
  };
}

function mockProposalsList(proposals: ProposalPanelDTO[]) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/painel/propostas?dealId=deal-1&pageSize=100") {
      return { ok: true, json: async () => ({ proposals }) };
    }
    return { ok: true, json: async () => ({}) };
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PropostasTab — botão [Renegociar] (hotfix final PR 8, item 1)", () => {
  it("A. REJECTED e isCurrent=true: mostra [Renegociar]; clicar chama o endpoint dedicado", async () => {
    mockProposalsList([baseProposal({ isCurrent: true, status: "REJECTED" })]);
    render(<PropostasTab deal={DEAL} onDealChanged={() => {}} />);

    const button = await screen.findByRole("button", { name: "Renegociar" });
    expect(button).toBeInTheDocument();

    fetchMock.mockImplementationOnce(async () => ({
      ok: true,
      json: async () => ({ moved: true }),
    }));
    button.click();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/propostas/prop-1/renegociar",
        { method: "POST" },
      );
    });
  });

  it("B. REJECTED mas isCurrent=false (alternativa antiga): NÃO mostra [Renegociar]", async () => {
    mockProposalsList([
      baseProposal({ id: "prop-current", isCurrent: true, status: "SENT" }),
      baseProposal({ id: "prop-old", isCurrent: false, status: "REJECTED" }),
    ]);
    render(<PropostasTab deal={DEAL} onDealChanged={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await screen.findAllByText("Proposta de teste");
    expect(
      screen.queryByRole("button", { name: "Renegociar" }),
    ).not.toBeInTheDocument();
  });

  it("isCurrent=true mas status !== REJECTED (ex.: SENT): NÃO mostra [Renegociar]", async () => {
    mockProposalsList([baseProposal({ isCurrent: true, status: "SENT" })]);
    render(<PropostasTab deal={DEAL} onDealChanged={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      screen.queryByRole("button", { name: "Renegociar" }),
    ).not.toBeInTheDocument();
  });
});
