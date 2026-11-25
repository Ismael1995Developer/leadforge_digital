import { describe, expect, it } from "vitest";
import { SAAS_NAV } from "./saas-nav";

describe("navegação da Gestão SaaS", () => {
  it("coloca Gestão de Módulos imediatamente depois de Suporte", () => {
    const labels = SAAS_NAV.map((item) => item.label);
    expect(labels.indexOf("Gestão de Módulos")).toBe(
      labels.indexOf("Suporte") + 1,
    );
    expect(SAAS_NAV.at(-1)?.href).toBe("/dashboard/saas/modulos");
  });
});
