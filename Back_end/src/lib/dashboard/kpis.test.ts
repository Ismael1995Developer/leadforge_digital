import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

// dashboard/kpis.ts importa getActiveSpace (@backend/lib/spaces/server), que puxa
// next/headers + @/auth — server-only, quebra a resolução do next-auth fora
// do runtime de requisição do Next.js (mesmo problema documentado no
// cabeçalho de ./dateRange.ts). O mock evita a cadeia; nenhuma das duas
// funções testadas aqui chama auth().
vi.mock("@/auth", () => ({ auth: vi.fn() }));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    commercialFlowEvent: { groupBy: vi.fn() },
    proposal: { findMany: vi.fn() },
    deal: { findMany: vi.fn() },
  },
}));

import { prisma } from "@backend/lib/prisma";
import { computeProposalsSentInRange } from "./kpis";
import type { DashboardKpiRange } from "./dateRange";
import type { DashboardKpiFilters } from "./kpis";

const groupBy = prisma.commercialFlowEvent.groupBy as unknown as ReturnType<
  typeof vi.fn
>;
const findManyProposal = prisma.proposal.findMany as unknown as ReturnType<
  typeof vi.fn
>;
const findManyDeal = prisma.deal.findMany as unknown as ReturnType<
  typeof vi.fn
>;

const AUGUST: DashboardKpiRange = {
  start: new Date("2026-08-01T00:00:00.000Z"),
  end: new Date("2026-09-01T00:00:00.000Z"),
  previousStart: new Date("2026-07-01T00:00:00.000Z"),
  previousEnd: new Date("2026-08-01T00:00:00.000Z"),
};

function baseFilters(
  overrides: Partial<DashboardKpiFilters> = {},
): DashboardKpiFilters {
  return { range: AUGUST, ...overrides };
}

const scopeFilter: Prisma.DealWhereInput = {
  tenantId: "leadforge",
  space: "marketing",
  deletedAt: null,
};

describe("computeProposalsSentInRange", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findManyDeal.mockResolvedValue([]);
  });

  it("1. primeiro envio dentro do período → conta", async () => {
    groupBy.mockResolvedValue([
      {
        proposalId: "p1",
        _min: { createdAt: new Date("2026-08-10T12:00:00.000Z") },
      },
    ]);
    findManyProposal.mockResolvedValue([{ id: "p1", dealId: null }]);

    const count = await computeProposalsSentInRange({
      space: "marketing",
      range: AUGUST,
      filters: baseFilters(),
      scopeFilter,
    });

    expect(count).toBe(1);
  });

  it("2. primeiro envio antes do período + reenvio dentro → NÃO conta de novo", async () => {
    // _min.createdAt é o PRIMEIRO evento (julho) — um reenvio em agosto não
    // muda o mínimo. O groupBy real nunca devolveria a data do reenvio aqui;
    // o mock simula exatamente esse comportamento.
    groupBy.mockResolvedValue([
      {
        proposalId: "p1",
        _min: { createdAt: new Date("2026-07-15T09:00:00.000Z") },
      },
    ]);
    findManyProposal.mockResolvedValue([{ id: "p1", dealId: null }]);

    const count = await computeProposalsSentInRange({
      space: "marketing",
      range: AUGUST,
      filters: baseFilters(),
      scopeFilter,
    });

    expect(count).toBe(0);
    // Nem chega a consultar Proposal — nenhum id passou no filtro de período.
    expect(findManyProposal).not.toHaveBeenCalled();
  });

  it("3. propostas diferentes contam separadamente", async () => {
    groupBy.mockResolvedValue([
      {
        proposalId: "p1",
        _min: { createdAt: new Date("2026-08-05T00:00:00.000Z") },
      },
      {
        proposalId: "p2",
        _min: { createdAt: new Date("2026-08-20T00:00:00.000Z") },
      },
    ]);
    findManyProposal.mockResolvedValue([
      { id: "p1", dealId: null },
      { id: "p2", dealId: null },
    ]);

    const count = await computeProposalsSentInRange({
      space: "marketing",
      range: AUGUST,
      filters: baseFilters(),
      scopeFilter,
    });

    expect(count).toBe(2);
  });

  it("4. isolamento tenant/space — o groupBy é chamado escopado ao tenant e ao space recebidos", async () => {
    groupBy.mockResolvedValue([]);

    await computeProposalsSentInRange({
      space: "solar",
      range: AUGUST,
      filters: baseFilters(),
      scopeFilter,
    });

    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: "leadforge",
          space: "solar",
          type: "proposal.sent",
        }),
      }),
    );
  });

  it("5. filtro de CRM ativo: só conta proposta cujo Deal atual bate no filtro", async () => {
    groupBy.mockResolvedValue([
      {
        proposalId: "p1",
        _min: { createdAt: new Date("2026-08-05T00:00:00.000Z") },
      },
      {
        proposalId: "p2",
        _min: { createdAt: new Date("2026-08-06T00:00:00.000Z") },
      },
      {
        proposalId: "p3",
        _min: { createdAt: new Date("2026-08-07T00:00:00.000Z") },
      },
    ]);
    findManyProposal.mockResolvedValue([
      { id: "p1", dealId: "deal-do-vendedor-x" },
      { id: "p2", dealId: "deal-de-outro-vendedor" },
      { id: "p3", dealId: null }, // sem deal — não dá pra atribuir ao filtro
    ]);
    // Só o deal do vendedor X sobrevive ao scopeFilter (assigneeId).
    findManyDeal.mockResolvedValue([{ id: "deal-do-vendedor-x" }]);

    const filters = baseFilters({ assigneeId: "vendedor-x" });
    const filteredScope: Prisma.DealWhereInput = {
      ...scopeFilter,
      assigneeId: "vendedor-x",
    };

    const count = await computeProposalsSentInRange({
      space: "marketing",
      range: AUGUST,
      filters,
      scopeFilter: filteredScope,
    });

    expect(count).toBe(1);
    expect(findManyDeal).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ assigneeId: "vendedor-x" }),
      }),
    );
  });

  it("6. respeita soft delete — proposta apagada não é contada mesmo com evento no período", async () => {
    groupBy.mockResolvedValue([
      {
        proposalId: "p1",
        _min: { createdAt: new Date("2026-08-10T00:00:00.000Z") },
      },
    ]);
    // Simula o comportamento real: prisma.proposal.findMany já filtra
    // deletedAt: null, então uma proposta apagada não volta na lista.
    findManyProposal.mockResolvedValue([]);

    const count = await computeProposalsSentInRange({
      space: "marketing",
      range: AUGUST,
      filters: baseFilters(),
      scopeFilter,
    });

    expect(count).toBe(0);
    expect(findManyProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deletedAt: null }),
      }),
    );
  });
});
