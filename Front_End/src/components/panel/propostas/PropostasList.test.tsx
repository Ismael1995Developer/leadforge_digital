// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { ProposalDTO } from "@backend/lib/propostas/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { PropostasList } from "./PropostasList";

function proposal(overrides: Partial<ProposalDTO>): ProposalDTO {
  return {
    id: "prop-1",
    tenantId: "leadforge",
    space: "marketing",
    clientId: null,
    clientName: "Cliente Teste",
    dealId: null,
    shareToken: "token-1",
    title: "Proposta de teste",
    items: [],
    discount: null,
    billingCadence: null,
    total: 1000,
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
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  } as ProposalDTO;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PropostasList — proposta vencida", () => {
  it("mostra 'Vencida' e a data de validade", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          proposals: [
            proposal({
              status: "EXPIRED",
              validUntil: "2026-09-30T00:00:00.000Z",
            }),
          ],
        }),
      }),
    );

    render(<PropostasList space={{ accent: {} } as SpaceConfig} embedded />);

    expect(await screen.findByText("Vencida")).toBeInTheDocument();
    expect(screen.getByText("Válida até 30/09/26")).toBeInTheDocument();
  });
});
