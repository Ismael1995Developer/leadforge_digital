/**
 * `requiresClientForTask`/`resolveEffectiveWorkContext` (PR12) — pura, sem
 * banco. Cobre a matriz de decisão da auditoria (§23): `workContext`
 * explícito, o override estrutural de `contractId`, o gate por
 * `SpaceConfig.requireClientForOperationalTasks` (nunca `showClients`
 * sozinho), e a exclusão deliberada de `proposalId`/`category` como sinal.
 */
import { describe, it, expect } from "vitest";
import { requiresClientForTask, resolveEffectiveWorkContext } from "./policy";

describe("requiresClientForTask — PR12", () => {
  it("marketing + CLIENT_OPERATIONAL → true", () => {
    expect(
      requiresClientForTask({
        space: "marketing",
        workContext: "CLIENT_OPERATIONAL",
      }),
    ).toBe(true);
  });

  it("marketing + COMMERCIAL → false", () => {
    expect(
      requiresClientForTask({ space: "marketing", workContext: "COMMERCIAL" }),
    ).toBe(false);
  });

  it("marketing + INTERNAL → false", () => {
    expect(
      requiresClientForTask({ space: "marketing", workContext: "INTERNAL" }),
    ).toBe(false);
  });

  it("marketing + sem workContext (legado null) → false", () => {
    expect(
      requiresClientForTask({ space: "marketing", workContext: null }),
    ).toBe(false);
    expect(requiresClientForTask({ space: "marketing" })).toBe(false);
  });

  it("marketing + contractId → true, mesmo com workContext ausente", () => {
    expect(
      requiresClientForTask({
        space: "marketing",
        contractId: "contract-1",
      }),
    ).toBe(true);
  });

  it("marketing + contractId + workContext INTERNAL forjado → continua true (override estrutural nunca é burlável)", () => {
    expect(
      requiresClientForTask({
        space: "marketing",
        workContext: "INTERNAL",
        contractId: "contract-1",
      }),
    ).toBe(true);
  });

  it("solar (flag OFF) + CLIENT_OPERATIONAL → false", () => {
    expect(
      requiresClientForTask({
        space: "solar",
        workContext: "CLIENT_OPERATIONAL",
      }),
    ).toBe(false);
  });

  it("solar (flag OFF) + contractId → false (a flag decide antes de qualquer outro sinal)", () => {
    expect(
      requiresClientForTask({ space: "solar", contractId: "contract-1" }),
    ).toBe(false);
  });

  it("myfamily (flag OFF) + CLIENT_OPERATIONAL → false", () => {
    expect(
      requiresClientForTask({
        space: "myfamily",
        workContext: "CLIENT_OPERATIONAL",
      }),
    ).toBe(false);
  });

  it("particular (flag OFF) + CLIENT_OPERATIONAL → false", () => {
    expect(
      requiresClientForTask({
        space: "particular",
        workContext: "CLIENT_OPERATIONAL",
      }),
    ).toBe(false);
  });

  it("proposalId sozinho NÃO implica operacional — a função nem aceita esse campo (auditoria PR12 §4)", () => {
    // Segurança de tipo: `requiresClientForTask` não tem parâmetro
    // `proposalId` — só `workContext`/`contractId` decidem. Um follow-up
    // comercial que carrega `proposalId` continua `false` sem
    // `workContext: "CLIENT_OPERATIONAL"` explícito.
    expect(
      requiresClientForTask({ space: "marketing", workContext: "COMMERCIAL" }),
    ).toBe(false);
  });
});

describe("resolveEffectiveWorkContext — PR12", () => {
  it("sem contractId: devolve o workContext recebido (ou null)", () => {
    expect(resolveEffectiveWorkContext("COMMERCIAL", null)).toBe("COMMERCIAL");
    expect(resolveEffectiveWorkContext(null, null)).toBeNull();
    expect(resolveEffectiveWorkContext(undefined, undefined)).toBeNull();
  });

  it("com contractId: sempre CLIENT_OPERATIONAL, independente do workContext recebido", () => {
    expect(resolveEffectiveWorkContext(null, "contract-1")).toBe(
      "CLIENT_OPERATIONAL",
    );
    expect(resolveEffectiveWorkContext("INTERNAL", "contract-1")).toBe(
      "CLIENT_OPERATIONAL",
    );
    expect(resolveEffectiveWorkContext("COMMERCIAL", "contract-1")).toBe(
      "CLIENT_OPERATIONAL",
    );
  });

  describe("origin (correção pós-#295, item 1) — trava contexto de Task com proposalId", () => {
    it("proposalId + workContext já persistido (não-nulo): ignora o valor recebido, preserva o persistido", () => {
      expect(
        resolveEffectiveWorkContext("INTERNAL", null, {
          proposalId: "prop-1",
          currentWorkContext: "CLIENT_OPERATIONAL",
        }),
      ).toBe("CLIENT_OPERATIONAL");
      expect(
        resolveEffectiveWorkContext("CLIENT_OPERATIONAL", null, {
          proposalId: "prop-1",
          currentWorkContext: "COMMERCIAL",
        }),
      ).toBe("COMMERCIAL");
    });

    it("proposalId + workContext persistido ainda null (legado): não trava, usa o valor recebido", () => {
      expect(
        resolveEffectiveWorkContext("CLIENT_OPERATIONAL", null, {
          proposalId: "prop-1",
          currentWorkContext: null,
        }),
      ).toBe("CLIENT_OPERATIONAL");
    });

    it("sem proposalId: origin não tem efeito, mesmo com currentWorkContext setado", () => {
      expect(
        resolveEffectiveWorkContext("INTERNAL", null, {
          proposalId: null,
          currentWorkContext: "CLIENT_OPERATIONAL",
        }),
      ).toBe("INTERNAL");
    });

    it("contractId continua o override mais forte — vence mesmo com proposalId+currentWorkContext setados", () => {
      expect(
        resolveEffectiveWorkContext("COMMERCIAL", "contract-1", {
          proposalId: "prop-1",
          currentWorkContext: "COMMERCIAL",
        }),
      ).toBe("CLIENT_OPERATIONAL");
    });
  });
});
