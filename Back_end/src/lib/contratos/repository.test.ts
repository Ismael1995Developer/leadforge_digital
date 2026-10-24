import { beforeEach, describe, expect, it, vi } from "vitest";

// contratos/repository.ts importa spaces/server (getActiveSpaceId), que
// puxa next/headers + @/auth — server-only, quebra fora do runtime de
// requisição do Next.js (mesmo problema documentado no AGENTS.md).
// getActiveSpaceId é mockado como vi.fn() controlável por teste porque este
// arquivo testa justamente as duas variantes de getContract: com e sem
// spaceOverride.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: { contract: { findFirst: vi.fn() } },
}));

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getContract } from "./repository";

const findFirst = prisma.contract.findFirst as unknown as ReturnType<
  typeof vi.fn
>;
const activeSpaceId = getActiveSpaceId as unknown as ReturnType<typeof vi.fn>;

/** Shape mínimo que toContractDTO precisa, além dos campos do teste. */
function fakeContractRow(overrides: {
  id: string;
  title: string;
  space: string;
}) {
  return {
    ...overrides,
    startDate: new Date("2026-01-01T00:00:00.000Z"),
    endDate: new Date("2027-01-01T00:00:00.000Z"),
    totalValue: 1000,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    deletedAt: null,
    signedAt: null,
    sentAt: null,
    signatureDeadline: null,
    renewalAdjustmentPct: null,
    client: null,
  };
}

describe("getContract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("2. sem spaceOverride, preserva o comportamento atual: resolve o espaço via getActiveSpaceId()", async () => {
    activeSpaceId.mockResolvedValue("marketing");
    findFirst.mockResolvedValue(
      fakeContractRow({
        id: "contract-1",
        title: "Contrato",
        space: "marketing",
      }),
    );

    const result = await getContract("contract-1");

    expect(activeSpaceId).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "contract-1",
          space: "marketing",
        }),
      }),
    );
    expect(result?.id).toBe("contract-1");
  });

  it("com spaceOverride, usa o espaço informado e NÃO chama getActiveSpaceId()", async () => {
    findFirst.mockResolvedValue(
      fakeContractRow({
        id: "contract-2",
        title: "Contrato Solar",
        space: "solar",
      }),
    );

    const result = await getContract("contract-2", "solar");

    expect(activeSpaceId).not.toHaveBeenCalled();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "contract-2", space: "solar" }),
      }),
    );
    expect(result?.id).toBe("contract-2");
  });

  it("3. contrato de outro space não é retornado — o filtro de space é aplicado, não decorativo", async () => {
    // Simula o comportamento real do banco: o WHERE com space="marketing"
    // não bate com um contrato que só existe em "solar", então a query real
    // devolveria null. O mock aqui confirma que getContract passa o space
    // certo pro filtro — a exclusão de fato é garantida pelo WHERE do
    // Postgres, provado separadamente no teste de integração do aceite.
    findFirst.mockResolvedValue(null);

    const result = await getContract("contract-de-outro-space", "marketing");

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "contract-de-outro-space",
          space: "marketing",
        }),
      }),
    );
    expect(result).toBeNull();
  });
});
