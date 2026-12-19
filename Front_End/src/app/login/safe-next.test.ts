import { describe, expect, it, vi } from "vitest";
import { goAfterLogin, LEGISPRO_ENTRY_PATH, safeNextPath } from "./safe-next";

describe("destino depois do login", () => {
  it("aceita só a área do titular e o Flow", () => {
    expect(safeNextPath("/conta/plano?produto=erp_juridico")).toBe(
      "/conta/plano?produto=erp_juridico",
    );
    expect(safeNextPath("/flow/plano")).toBe("/flow/plano");
  });

  it("recusa redirecionamento aberto e caminho fora da lista", () => {
    for (const bad of [
      "https://evil.test/conta/",
      "//evil.test/conta/",
      "/\evil.test",
      "/dashboard",
      "/conta",
      "conta/plano",
      "/conta/ x",
      null,
      undefined,
      "",
    ]) {
      expect(safeNextPath(bad)).toBeNull();
    }
    expect(safeNextPath(["/flow", "/x"])).toBe("/flow");
  });
});

describe("ponte do LegisPro como destino (076.8)", () => {
  it("aceita só o caminho exato da ponte", () => {
    expect(safeNextPath("/api/saas/legispro/entrar")).toBe(LEGISPRO_ENTRY_PATH);
    for (const bad of [
      "/api/saas/legispro/entrar?via=google",
      "/api/saas/legispro/entrar/",
      "/api/saas/legispro/entrarx",
      "/api/saas/legispro/abrir",
      "/api/saas/admin/sij",
      "/api/",
      "//api/saas/legispro/entrar",
    ]) {
      expect(safeNextPath(bad)).toBeNull();
    }
  });

  it("rota do servidor vai por navegação completa; página, pelo roteador", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    try {
      const router = { push: vi.fn() };
      goAfterLogin(router, LEGISPRO_ENTRY_PATH);
      expect(assign).toHaveBeenCalledWith(LEGISPRO_ENTRY_PATH);
      expect(router.push).not.toHaveBeenCalled();
      goAfterLogin(router, "/flow");
      expect(router.push).toHaveBeenCalledWith("/flow");
      expect(assign).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
