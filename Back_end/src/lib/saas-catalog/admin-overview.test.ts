import { describe, expect, it } from "vitest";
import { buildStageBreakdown } from "./admin-overview";

describe("buildStageBreakdown", () => {
  it("devolve todas as etapas na ordem do CRM, com zero nas vazias", () => {
    const out = buildStageBreakdown(
      new Map([
        ["saas_plus", 3],
        ["saas_em_risco", 1],
      ]),
    );
    expect(out.map((s) => s.slug)).toEqual([
      "saas_cadastro",
      "saas_free_ativo",
      "saas_plus",
      "saas_premium",
      "saas_em_risco",
      "saas_cancelada",
    ]);
    expect(out.find((s) => s.slug === "saas_plus")).toMatchObject({
      label: "Plus",
      count: 3,
    });
    expect(out.find((s) => s.slug === "saas_free_ativo")?.count).toBe(0);
  });

  it("ignora etapa desconhecida em vez de inventar linha", () => {
    const out = buildStageBreakdown(new Map([["etapa_manual", 9]]));
    expect(out).toHaveLength(6);
    expect(out.reduce((n, s) => n + s.count, 0)).toBe(0);
  });
});
