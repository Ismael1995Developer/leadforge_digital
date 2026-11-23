import { describe, expect, it } from "vitest";
import {
  ADULT_COMPLETION_PATH,
  adultDeclarationPending,
  adultGate,
  safeAdultNext,
} from "./adult-gate";

describe("adultDeclarationPending — Feature-049.4", () => {
  it("pessoa sem declaração fica pendente; com declaração, não", () => {
    expect(
      adultDeclarationPending({ kind: "HUMAN", adultDeclaredAt: null }),
    ).toBe(true);
    expect(
      adultDeclarationPending({ kind: "HUMAN", adultDeclaredAt: new Date() }),
    ).toBe(false);
  });

  it("conta de IA nunca fica pendente (não entra pelo login)", () => {
    expect(adultDeclarationPending({ kind: "AI", adultDeclaredAt: null })).toBe(
      false,
    );
  });
});

describe("adultGate", () => {
  it("sem pendência, tudo passa", () => {
    expect(adultGate(false, "/dashboard")).toEqual({ kind: "pass" });
    expect(adultGate(false, "/api/painel/crm")).toEqual({ kind: "pass" });
  });

  it("páginas autenticadas levam à tela de completar, guardando o destino", () => {
    expect(adultGate(true, "/dashboard/financeiro", "?aba=1")).toEqual({
      kind: "redirect",
      to: `${ADULT_COMPLETION_PATH}?next=${encodeURIComponent("/dashboard/financeiro?aba=1")}`,
    });
    for (const path of ["/flow", "/hub", "/cadastro/painel", "/conta/plano"]) {
      expect(adultGate(true, path).kind).toBe("redirect");
    }
  });

  it("a própria tela, o login e o site público continuam livres", () => {
    for (const path of [
      ADULT_COMPLETION_PATH,
      "/",
      "/login",
      "/legispro",
      "/politicas/termos",
      "/cadastro",
    ]) {
      expect(adultGate(true, path)).toEqual({ kind: "pass" });
    }
  });

  it("APIs do painel respondem 403; sessão, sair e completar seguem livres", () => {
    for (const path of [
      "/api/painel/crm",
      "/api/flow/conta",
      "/api/hub/projetos",
      "/api/saas/assinaturas",
    ]) {
      expect(adultGate(true, path)).toEqual({ kind: "forbid" });
    }
    for (const path of [
      "/api/auth/maioridade",
      "/api/auth/session",
      "/api/auth/signout",
      "/api/public/cep/1",
      "/api/turnstile",
    ]) {
      expect(adultGate(true, path)).toEqual({ kind: "pass" });
    }
  });

  it("prefixo parecido não escapa (ex.: /api/authx, /contato)", () => {
    expect(adultGate(true, "/api/authx/qualquer")).toEqual({ kind: "forbid" });
    expect(adultGate(true, "/contato")).toEqual({ kind: "pass" });
    expect(adultGate(true, "/contas")).toEqual({ kind: "pass" });
  });
});

describe("safeAdultNext", () => {
  it("só aceita caminho interno; o resto vai ao painel", () => {
    expect(safeAdultNext("/flow/plano?x=1")).toBe("/flow/plano?x=1");
    for (const bad of [
      null,
      undefined,
      "",
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      ADULT_COMPLETION_PATH,
      `${ADULT_COMPLETION_PATH}?next=/x`,
    ]) {
      expect(safeAdultNext(bad)).toBe("/dashboard");
    }
  });
});
