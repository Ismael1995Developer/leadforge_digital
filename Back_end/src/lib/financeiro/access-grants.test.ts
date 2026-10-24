import { describe, expect, it, vi } from "vitest";

// Só a regra pura: a gestão (tenant-scope → auth) não é carregada aqui.
vi.mock("@backend/lib/usuarios/tenant-scope", () => ({
  loadTenantMember: vi.fn(),
}));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));

import { normalizeFinanceGrants } from "./access-grants";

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
