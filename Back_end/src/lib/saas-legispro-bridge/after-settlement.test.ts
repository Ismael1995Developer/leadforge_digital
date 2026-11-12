import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  saasSubscription: { findUnique: vi.fn() },
}));
vi.mock("@backend/lib/prisma", () => ({ prisma: prismaMock }));
const syncMock = vi.hoisted(() => ({ syncOrganizationToLegispro: vi.fn() }));
vi.mock("./sync", () => syncMock);

import { syncLegisproForSubscription } from "./after-settlement";

describe("syncLegisproForSubscription", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LEGISPRO_BRIDGE_URL = "https://app.exemplo.com";
    process.env.LEGISPRO_PLATFORM_SECRET = "seg";
  });

  it("inerte sem URL/segredo da ponte", async () => {
    delete process.env.LEGISPRO_BRIDGE_URL;
    await syncLegisproForSubscription("sub1");
    expect(prismaMock.saasSubscription.findUnique).not.toHaveBeenCalled();
  });

  it("só sincroniza assinatura do erp_juridico", async () => {
    prismaMock.saasSubscription.findUnique.mockResolvedValue({
      organizationId: "org1",
      product: { key: "leadforge_flow" },
    });
    await syncLegisproForSubscription("sub1");
    expect(syncMock.syncOrganizationToLegispro).not.toHaveBeenCalled();
  });

  it("sincroniza a organização do erp_juridico", async () => {
    prismaMock.saasSubscription.findUnique.mockResolvedValue({
      organizationId: "org1",
      product: { key: "erp_juridico" },
    });
    await syncLegisproForSubscription("sub1");
    expect(syncMock.syncOrganizationToLegispro).toHaveBeenCalledWith("org1");
  });

  it("nunca lança: falha do Legispro é engolida", async () => {
    prismaMock.saasSubscription.findUnique.mockResolvedValue({
      organizationId: "org1",
      product: { key: "erp_juridico" },
    });
    syncMock.syncOrganizationToLegispro.mockRejectedValue(
      new Error("fora do ar"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(syncLegisproForSubscription("sub1")).resolves.toBeUndefined();
  });
});
