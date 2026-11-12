import { describe, expect, it } from "vitest";
import robots, { ROBOS_DE_IA } from "./robots";
import { SITE_URL } from "@backend/lib/site";

const PRIVADOS = [
  "/api/",
  "/dashboard/",
  "/login",
  "/recuperar-senha",
  "/redefinir-senha",
  "/verificar-email",
  "/convite",
  "/pagamento/",
];

function regras() {
  const { rules } = robots();
  return Array.isArray(rules) ? rules : [rules];
}

function regraDe(agente: string) {
  const regra = regras().find((r) =>
    Array.isArray(r.userAgent)
      ? r.userAgent.includes(agente)
      : r.userAgent === agente,
  );
  expect(regra, agente).toBeDefined();
  return regra!;
}

function disallows(agente: string): string[] {
  const { disallow } = regraDe(agente);
  if (disallow === undefined) return [];
  return Array.isArray(disallow) ? disallow : [disallow];
}

describe("robots.txt", () => {
  it("libera o site para todos os rastreadores", () => {
    expect(regraDe("*").allow).toBe("/");
  });

  it("não bloqueia os recursos do Next necessários à renderização", () => {
    expect(disallows("*").filter((p) => p.startsWith("/_next"))).toEqual([]);
  });

  it("mantém bloqueados exatamente os caminhos privados", () => {
    expect([...disallows("*")].sort()).toEqual([...PRIVADOS].sort());
  });

  it("aponta o sitemap e o host canônicos", () => {
    const doc = robots();
    expect(doc.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(doc.host).toBe(SITE_URL);
  });

  it("os 14 robôs de IA têm regra explícita, liberada", () => {
    expect(ROBOS_DE_IA).toHaveLength(14);
    expect(new Set(ROBOS_DE_IA).size).toBe(ROBOS_DE_IA.length);
    for (const robo of ROBOS_DE_IA) expect(regraDe(robo).allow).toBe("/");
  });

  // Grupo com nome substitui o `*` para aquele robô: sem repetir os
  // bloqueios, a área logada ficaria liberada justamente para eles.
  it("o grupo dos robôs de IA repete os mesmos bloqueios do *", () => {
    for (const robo of ROBOS_DE_IA) {
      expect([...disallows(robo)].sort(), robo).toEqual([...PRIVADOS].sort());
    }
  });
});
