import { beforeEach, describe, expect, it, vi } from "vitest";

// clientes/repository.ts importa spaces/server (getActiveSpaceId), que puxa
// next/headers + @/auth — server-only, quebra fora do runtime de requisição
// do Next.js (mesmo problema documentado no AGENTS.md). getActiveSpaceId é
// mockado como vi.fn() controlável por teste (não um valor fixo) porque este
// arquivo testa justamente as duas variantes de getClient: com e sem
// spaceOverride.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { client: { findFirst: vi.fn() } },
}));

import { prisma } from "@/lib/prisma";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getClient } from "./repository";

const findFirst = prisma.client.findFirst as unknown as ReturnType<
  typeof vi.fn
>;
const activeSpaceId = getActiveSpaceId as unknown as ReturnType<typeof vi.fn>;

/** Shape mínimo que toClientDTO precisa (datas), além dos campos do teste. */
function fakeClientRow(overrides: {
  id: string;
  companyName: string;
  space: string;
}) {
  return {
    ...overrides,
    startDate: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    deletedAt: null,
    billingBlockedAt: null,
  };
}

describe("getClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("4. sem spaceOverride, preserva o comportamento atual: resolve o espaço via getActiveSpaceId()", async () => {
    activeSpaceId.mockResolvedValue("marketing");
    findFirst.mockResolvedValue(
      fakeClientRow({
        id: "client-1",
        companyName: "Cliente",
        space: "marketing",
      }),
    );

    const result = await getClient("client-1");

    expect(activeSpaceId).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "client-1",
          space: "marketing",
        }),
      }),
    );
    expect(result?.id).toBe("client-1");
  });

  it("com spaceOverride, usa o espaço informado e NÃO chama getActiveSpaceId()", async () => {
    findFirst.mockResolvedValue(
      fakeClientRow({
        id: "client-2",
        companyName: "Cliente Solar",
        space: "solar",
      }),
    );

    const result = await getClient("client-2", "solar");

    expect(activeSpaceId).not.toHaveBeenCalled();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "client-2", space: "solar" }),
      }),
    );
    expect(result?.id).toBe("client-2");
  });

  it("5. client de outro space não é retornado — o filtro de space é aplicado, não decorativo", async () => {
    // Simula o comportamento real do banco: o WHERE com space="marketing"
    // não bate com um client que só existe em "solar", então a query real
    // devolveria null. O mock aqui só confirma que getClient passa o space
    // certo pro filtro — quem garante a exclusão de fato é o WHERE do
    // Postgres, provado separadamente no teste de integração (cenário 5).
    findFirst.mockResolvedValue(null);

    const result = await getClient("client-de-outro-space", "marketing");

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "client-de-outro-space",
          space: "marketing",
        }),
      }),
    );
    expect(result).toBeNull();
  });
});
