import { describe, expect, it } from "vitest";
import { supportWriteBlocked } from "./write-guard";

const blocked = (method: string, pathname: string, hasSupportCookie = true) =>
  supportWriteBlocked({ hasSupportCookie, method, pathname });

describe("modo suporte somente leitura (trava do middleware)", () => {
  it("com o cookie, recusa qualquer escrita, em qualquer caminho", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(blocked(method, "/api/painel/crm/deals")).toBe(true);
    }
    expect(blocked("POST", "/flow/crm")).toBe(true);
    expect(blocked("POST", "/api/saas/suporte")).toBe(true);
  });

  it("deixa ler, sair do suporte e o login/logout", () => {
    expect(blocked("GET", "/api/painel/crm/deals")).toBe(false);
    expect(blocked("HEAD", "/flow")).toBe(false);
    expect(blocked("POST", "/api/saas/suporte/sair")).toBe(false);
    expect(blocked("POST", "/api/auth/signout")).toBe(false);
  });

  it("sem o cookie nada muda", () => {
    expect(blocked("POST", "/api/painel/crm/deals", false)).toBe(false);
  });
});
