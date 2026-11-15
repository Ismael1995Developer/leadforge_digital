import { describe, expect, it } from "vitest";

import { safeReturnPath } from "./return-path";

describe("safeReturnPath (033.A5)", () => {
  it("aceita só /conta/plano com a query de contratação", () => {
    expect(safeReturnPath("/conta/plano")).toBe("/conta/plano");
    expect(
      safeReturnPath(
        "/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly",
      ),
    ).toBe("/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly");
  });
  it("descarta URL externa, //host, outros caminhos e lixo", () => {
    for (const bad of [
      "https://evil.test/conta/plano",
      "//evil.test",
      "/conta/plano/../../dashboard",
      "/dashboard",
      "/conta/planoX",
      "/conta/plano?x=<script>",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      "/conta/plano?" + "a".repeat(300),
    ]) {
      expect(safeReturnPath(bad as string)).toBeNull();
    }
  });
});
