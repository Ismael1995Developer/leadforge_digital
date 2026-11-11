/**
 * Garante o modo sombra da 017.1 pela estrutura do código:
 * (1) o motor é puro (sem banco, rede, disco, log, Next/Nest);
 * (2) fora da pasta, só a camada de aplicação `lib/saas-quota` o importa
 *     (017.3): nenhuma rota, guard, job ou gateway o chama direto. Rotas usam
 *     `withQuota`, que é quem decide modo, transação e trilha.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PASTA = join(ROOT, "Back_end", "src", "lib", "saas-entitlements");

function arquivos(dir: string, saida: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome === ".next" || nome === "gateway") {
      continue;
    }
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) arquivos(caminho, saida);
    else if (/\.(ts|tsx)$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

describe("modo sombra (017.1)", () => {
  const fonte = arquivos(PASTA).filter((f) => !f.endsWith(".test.ts"));

  it("o motor não tem efeito colateral: sem banco, rede, disco, log ou framework", () => {
    expect(fonte.length).toBeGreaterThanOrEqual(5);
    const proibido =
      /@prisma|lib\/prisma|node:fs|from "fs"|node:http|node:net|\bfetch\(|console\.|process\.env|next\/|@nestjs|auth-guard|lib\/logger/;
    for (const f of fonte) {
      const texto = readFileSync(f, "utf8");
      expect(proibido.test(texto), relative(ROOT, f)).toBe(false);
    }
  });

  it("só importa o resolvedor puro do catálogo", () => {
    for (const f of fonte) {
      const imports = [
        ...readFileSync(f, "utf8").matchAll(/from "(\.\.?\/[^"]+)"/g),
      ].map((m) => m[1]);
      for (const i of imports) {
        expect(
          i.startsWith("./") ||
            i === "../saas-catalog/resolve" ||
            i === "../saas-catalog/types",
          `${relative(ROOT, f)} → ${i}`,
        ).toBe(true);
      }
    }
  });

  it("fora da pasta, só lib/saas-quota importa o motor", () => {
    const APLICACAO = join(ROOT, "Back_end", "src", "lib", "saas-quota");
    const raizes = [
      join(ROOT, "Back_end", "src"),
      join(ROOT, "Front_End", "src"),
      join(ROOT, "scripts"),
    ];
    const ligados: string[] = [];
    for (const raiz of raizes) {
      for (const f of arquivos(raiz)) {
        if (f.startsWith(PASTA + sep)) continue;
        if (f.startsWith(APLICACAO + sep)) continue;
        if (/saas-entitlements/.test(readFileSync(f, "utf8"))) {
          ligados.push(relative(ROOT, f));
        }
      }
    }
    expect(ligados).toEqual([]);
  });
});
