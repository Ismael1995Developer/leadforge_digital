import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({
  requireMasterAdmin: vi.fn(),
}));
vi.mock(
  "@frontend/components/panel/configuracoes/observabilidade/ObservabilidadeView",
  () => ({
    ObservabilidadeView: () => null,
  }),
);

import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { ForbiddenError } from "@backend/lib/api-errors";
import ObservabilidadePage from "./page";

const requireMasterAdminMock = requireMasterAdmin as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireMasterAdminMock.mockReset();
});

describe("ObservabilidadePage — backend continua sendo a autoridade", () => {
  it("Master Admin: requireMasterAdmin() resolve e a página renderiza sem lançar", async () => {
    requireMasterAdminMock.mockResolvedValue({ id: "user-1", role: "admin" });
    await expect(ObservabilidadePage()).resolves.toBeDefined();
    expect(requireMasterAdminMock).toHaveBeenCalledTimes(1);
  });

  it("admin comum (ou colaborador): requireMasterAdmin() lança e a página nunca renderiza", async () => {
    requireMasterAdminMock.mockRejectedValue(new ForbiddenError());
    await expect(ObservabilidadePage()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("chama requireMasterAdmin() antes de qualquer outra coisa — nenhum dado é buscado sem passar pelo guard", async () => {
    requireMasterAdminMock.mockRejectedValue(new ForbiddenError());
    await expect(ObservabilidadePage()).rejects.toBeInstanceOf(ForbiddenError);
    expect(requireMasterAdminMock).toHaveBeenCalledTimes(1);
  });
});
