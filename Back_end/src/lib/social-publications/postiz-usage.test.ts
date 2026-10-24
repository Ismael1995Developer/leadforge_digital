import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ integrationFindMany: vi.fn() }));

vi.mock("@backend/lib/prisma", () => ({
  prisma: { clientIntegration: { findMany: mocks.integrationFindMany } },
}));

import { getPostizChannelUsage } from "./postiz-usage";

const scope = { tenantId: "leadforge", space: "marketing" };

function mapping(overrides: Record<string, unknown> = {}) {
  return {
    clientId: "c1",
    client: { companyName: "Cliente A" },
    config: {
      publishingProvider: "POSTIZ",
      channels: {
        FACEBOOK: { externalIntegrationId: "fb-a", displayName: "Página A" },
        INSTAGRAM: { externalIntegrationId: "ig-a", displayName: "Conta A" },
      },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getPostizChannelUsage", () => {
  it("conta os canais efetivamente escolhidos por cliente", async () => {
    mocks.integrationFindMany.mockResolvedValue([
      mapping(),
      mapping({
        clientId: "c2",
        client: { companyName: "Cliente B" },
        config: {
          publishingProvider: "POSTIZ",
          channels: {
            FACEBOOK: {
              externalIntegrationId: "fb-b",
              displayName: "Página B",
            },
          },
        },
      }),
    ]);

    await expect(getPostizChannelUsage(scope)).resolves.toEqual([
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
      { clientId: "c2", clientName: "Cliente B", channelsUsed: 1 },
    ]);
  });

  it("só busca vínculo vivo: CONNECTED, sem soft delete, cliente ativo, no tenant/espaço", async () => {
    mocks.integrationFindMany.mockResolvedValue([]);

    await getPostizChannelUsage(scope);

    expect(mocks.integrationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: "leadforge",
          space: "marketing",
          platform: "POSTIZ",
          status: "CONNECTED",
          deletedAt: null,
          client: { deletedAt: null },
        },
      }),
    );
  });

  it("vínculo com flag LEGACY não ocupa canal do plano", async () => {
    mocks.integrationFindMany.mockResolvedValue([
      mapping({
        config: {
          publishingProvider: "LEGACY",
          channels: {
            FACEBOOK: {
              externalIntegrationId: "fb-a",
              displayName: "Página A",
            },
          },
        },
      }),
    ]);

    await expect(getPostizChannelUsage(scope)).resolves.toEqual([]);
  });

  it("cliente sem canal escolhido conta zero, não some da lista", async () => {
    mocks.integrationFindMany.mockResolvedValue([
      mapping({ config: { publishingProvider: "POSTIZ" } }),
    ]);

    await expect(getPostizChannelUsage(scope)).resolves.toEqual([
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 0 },
    ]);
  });

  it("config corrompida não vira canal fantasma", async () => {
    mocks.integrationFindMany.mockResolvedValue([
      mapping({
        config: { publishingProvider: "POSTIZ", channels: { FACEBOOK: 42 } },
      }),
    ]);

    await expect(getPostizChannelUsage(scope)).resolves.toEqual([
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 0 },
    ]);
  });
});
