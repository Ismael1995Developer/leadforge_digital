import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next";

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
