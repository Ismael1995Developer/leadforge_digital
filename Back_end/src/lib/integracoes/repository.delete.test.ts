import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, update } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: { clientIntegration: { findFirst, update } },
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(async () => "marketing"),
}));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn(async () => "leadforge"),
}));
vi.mock("@backend/lib/clientes/repository", () => ({ getClient: vi.fn() }));

import { deleteIntegration } from "./repository";
import { INTEGRATION_PLATFORMS } from "./types";

describe("deleteIntegration — allowlist de plataformas", () => {
  beforeEach(() => {
    findFirst.mockReset();
    update.mockReset();
    findFirst.mockResolvedValue({ id: "int-1" });
  });

  it.each(["POSTIZ", "BOLTEN"])(
    "%s não é removível pela rota genérica (vínculo intacto)",
    async (platform) => {
      await expect(deleteIntegration("c1", platform)).rejects.toMatchObject({
        status: 400,
      });
      expect(findFirst).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each(["", "NAO_EXISTE", "meta_ads", "__proto__"])(
    "valor inválido %j responde 400 sem tocar o banco",
    async (platform) => {
      await expect(deleteIntegration("c1", platform)).rejects.toMatchObject({
        status: 400,
      });
      expect(findFirst).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each(INTEGRATION_PLATFORMS)(
    "%s (ficha genérica) continua removível, só no tenant e espaço da sessão",
    async (platform) => {
      await deleteIntegration("c1", platform);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: "leadforge",
            space: "marketing",
            clientId: "c1",
            platform,
            deletedAt: null,
          }),
        }),
      );
      expect(update).toHaveBeenCalledTimes(1);
    },
  );
});
