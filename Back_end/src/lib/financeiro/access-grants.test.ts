import { describe, expect, it, vi } from "vitest";

// Só a regra pura: a gestão (tenant-scope → auth) não é carregada aqui.
vi.mock("@backend/lib/usuarios/tenant-scope", () => ({
  loadTenantMember: vi.fn(),
}));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));

import {
  assertConsolidatedGrantAllowed,
  normalizeFinanceGrants,
} from "./access-grants";

describe("normalizeFinanceGrants", () => {
  it("escrita leva leitura junto, em ordem e sem repetição", () => {
    expect(normalizeFinanceGrants(["WRITE"])).toEqual(["READ", "WRITE"]);
    expect(
      normalizeFinanceGrants(["SENSITIVE", "WRITE", "READ", "READ"]),
    ).toEqual(["READ", "WRITE", "SENSITIVE"]);
  });

  it("salário sem ver os lançamentos é recusado, não promovido em silêncio", () => {
    expect(() => normalizeFinanceGrants(["SENSITIVE"])).toThrow(
      /ver os lançamentos/,
    );
  });

  it("lista vazia é revogar tudo", () => {
    expect(normalizeFinanceGrants([])).toEqual([]);
  });
});

describe("CONSOLIDATED (Feature-005)", () => {
  const ia = { kind: "AI", name: "Claude" };
  const pessoa = { kind: "HUMAN", name: "Ana" };

  it("vale sozinha: os totais não exigem ver os lançamentos", () => {
    expect(normalizeFinanceGrants(["CONSOLIDATED"])).toEqual(["CONSOLIDATED"]);
    expect(normalizeFinanceGrants(["CONSOLIDATED", "WRITE"])).toEqual([
      "READ",
      "WRITE",
      "CONSOLIDATED",
    ]);
  });

  it("agente no espaço hub: aceita", () => {
    expect(() =>
      assertConsolidatedGrantAllowed(ia, "marketing", ["CONSOLIDATED"]),
    ).not.toThrow();
  });

  it("fora do hub: recusa", () => {
    expect(() =>
      assertConsolidatedGrantAllowed(ia, "myfamily", ["CONSOLIDATED"]),
    ).toThrow(/só no espaço LeadForge Digital/);
  });

  it("pessoa: recusa, mesmo no hub", () => {
    expect(() =>
      assertConsolidatedGrantAllowed(pessoa, "marketing", [
        "READ",
        "CONSOLIDATED",
      ]),
    ).toThrow(/só para agentes de IA/);
  });

  it("sem CONSOLIDATED no pedido, nada a conferir", () => {
    expect(() =>
      assertConsolidatedGrantAllowed(pessoa, "myfamily", ["READ"]),
    ).not.toThrow();
  });
});
