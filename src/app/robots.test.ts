import { describe, expect, it } from "vitest";
import robots from "./robots";
import { SITE_URL } from "@/lib/site";

const PRIVADOS = [
  "/api/",
  "/dashboard/",
  "/login",
  "/recuperar-senha",
  "/redefinir-senha",
  "/pagamento/",
];

function regraGeral() {
  const { rules } = robots();
  const lista = Array.isArray(rules) ? rules : [rules];
  expect(lista).toHaveLength(1);
  const [regra] = lista;
  expect(regra.userAgent).toBe("*");
  return regra;
}

function disallows(): string[] {
  const { disallow } = regraGeral();
  if (disallow === undefined) return [];
  return Array.isArray(disallow) ? disallow : [disallow];
}

describe("robots.txt", () => {
  it("libera o site para todos os rastreadores", () => {
    expect(regraGeral().allow).toBe("/");
  });

  it("não bloqueia os recursos do Next necessários à renderização", () => {
    expect(disallows().filter((p) => p.startsWith("/_next"))).toEqual([]);
  });

  it("mantém bloqueados exatamente os caminhos privados", () => {
    expect([...disallows()].sort()).toEqual([...PRIVADOS].sort());
  });

  it("aponta o sitemap e o host canônicos", () => {
    const doc = robots();
    expect(doc.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(doc.host).toBe(SITE_URL);
  });
});
