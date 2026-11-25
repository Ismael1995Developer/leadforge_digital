import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({
  requireMasterAdmin: vi.fn(),
  isMasterAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpace: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

import {
  isMasterAdmin,
  requireMasterAdmin as requireMasterAdminSession,
} from "@backend/lib/auth-guard";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { auth } from "@/auth";
import {
  requireMasterAdmin,
  resolveMasterAccess,
  resolveSaasAdminAccess,
} from "./master-admin";

const guard = vi.mocked(requireMasterAdminSession);

beforeEach(() => {
  vi.mocked(isMasterAdmin).mockReset();
  vi.mocked(auth).mockReset();
  vi.mocked(getActiveSpace).mockReset();
  guard.mockReset();
});

/**
 * Bug-041: a sessão vence (ou é revogada) com a aba aberta. O middleware
 * ainda deixa passar (JWT válido) e o layout do painel redireciona ao login,
 * mas os layouts aninhados rodam em paralelo: a Gestão SaaS recebia o
 * `UnauthorizedError` do guard e o relançava — erro `request-error` no log
 * técnico a cada visita com sessão vencida.
 */
describe("master-admin — sessão vencida vai para o login", () => {
  it("resolveMasterAccess redireciona ao login em vez de lançar UnauthorizedError", async () => {
    guard.mockRejectedValue(new UnauthorizedError());
    await expect(resolveMasterAccess()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("resolveSaasAdminAccess (layout da Gestão SaaS) também redireciona", async () => {
    guard.mockRejectedValue(new UnauthorizedError());
    await expect(resolveSaasAdminAccess()).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    );
    expect(getActiveSpace).not.toHaveBeenCalled();
  });

  it("requireMasterAdmin (páginas de Configurações › SaaS) também redireciona", async () => {
    guard.mockRejectedValue(new UnauthorizedError());
    await expect(requireMasterAdmin()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});

describe("master-admin — comportamento que não muda", () => {
  it("Master com 2FA: ok", async () => {
    guard.mockResolvedValue({ id: "u1" });
    await expect(resolveMasterAccess()).resolves.toBe("ok");
  });

  it("Master sem 2FA: sem-2fa", async () => {
    guard.mockRejectedValue(new ForbiddenError());
    vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
    vi.mocked(isMasterAdmin).mockResolvedValue(true);
    await expect(resolveMasterAccess()).resolves.toBe("sem-2fa");
  });

  it("não Master: sem-master", async () => {
    guard.mockRejectedValue(new ForbiddenError());
    vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
    vi.mocked(isMasterAdmin).mockResolvedValue(false);
    await expect(resolveMasterAccess()).resolves.toBe("sem-master");
  });

  it("requireMasterAdmin continua lançando ForbiddenError para quem não é Master", async () => {
    guard.mockRejectedValue(new ForbiddenError());
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("erro inesperado continua subindo", async () => {
    guard.mockRejectedValue(new Error("banco fora"));
    await expect(resolveMasterAccess()).rejects.toThrow("banco fora");
  });
});
