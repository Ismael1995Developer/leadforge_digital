/**
 * Grafo de imports de VALOR, para as travas estruturais dos testes.
 *
 * Extraído de `test/architecture.test.ts` (segundo uso: a trava de rotas
 * liberadas a tenant SaaS, Bug-021 I.3). `importsDeValor` e `resolverBackend`
 * são os mesmos de antes, byte a byte; `resolverModulo` e `alcancaveis` são o
 * que a trava nova precisa: seguir imports em qualquer área, pelos aliases do
 * `tsconfig.json`.
 *
 * `import type` não conta: some no build.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

const RAIZ = process.cwd();
const CODIGO = /\.(ts|tsx|mts)$/;
const BACKEND = "Back_end/src";

// Imports de valor: ignora `import type`, `export type` e chaves só com `type`.
const IMPORT_VALOR =
  /\b(import|export)\s+(type\s+)?(?:([\w*{}\s,$]+?)\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

export function importsDeValor(arquivo: string): string[] {
  const texto = readFileSync(join(RAIZ, arquivo), "utf8");
  const specs: string[] = [];
  for (const m of texto.matchAll(IMPORT_VALOR)) {
    if (m[5]) {
      specs.push(m[5]);
      continue;
    }
    if (m[2]) continue; // import type / export type
    const nomes = m[3]?.trim();
    if (nomes?.startsWith("{")) {
      const itens = nomes
        .replace(/[{}]/g, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (itens.length > 0 && itens.every((s) => s.startsWith("type "))) {
        continue;
      }
    }
    specs.push(m[4]);
  }
  return specs;
}

/** Primeiro candidato que existe e é código, ou null. */
function primeiroArquivo(base: string, extras: readonly string[]) {
  for (const c of [base, ...extras.map((e) => `${base}${e}`)]) {
    try {
      if (readdirSync(join(RAIZ, c, "..")).includes(c.split("/").pop()!)) {
        if (CODIGO.test(c)) return c;
      }
    } catch {
      /* pasta inexistente: tenta o próximo */
    }
  }
  return null;
}

/** Só `@backend/` e relativo DENTRO do Back_end (regra da `architecture`). */
export function resolverBackend(spec: string, de: string): string | null {
  let base: string;
  if (spec.startsWith("@backend/")) base = `${BACKEND}/${spec.slice(9)}`;
  else if (spec.startsWith(".") && de.startsWith(`${BACKEND}/`)) {
    base = join(de, "..", spec).split(sep).join("/");
  } else return null;
  return primeiroArquivo(base, [".ts", ".tsx", "/index.ts"]);
}

/** Aliases do `tsconfig.json` (`paths`). */
const ALIASES: readonly [string, string][] = [
  ["@backend/", "Back_end/src/"],
  ["@frontend/", "Front_End/src/"],
  ["@website/", "WebSite/src/"],
  ["@/", "Front_End/src/"],
];

/** Qualquer import do repositório (alias ou relativo); pacote → null. */
export function resolverModulo(spec: string, de: string): string | null {
  let base: string | null = null;
  for (const [alias, pasta] of ALIASES) {
    if (spec.startsWith(alias)) {
      base = `${pasta}${spec.slice(alias.length)}`;
      break;
    }
  }
  if (base === null && spec.startsWith(".")) {
    base = join(de, "..", spec).split(sep).join("/");
  }
  if (base === null) return null;
  return primeiroArquivo(base, [".ts", ".tsx", "/index.ts", "/index.tsx"]);
}

const memoAlcance = new Map<string, ReadonlySet<string>>();

/**
 * Todo arquivo do repositório alcançável por imports de valor a partir de
 * `arquivo`, incluindo ele mesmo. Pacotes externos não entram.
 */
export function alcancaveis(arquivo: string): ReadonlySet<string> {
  const pronto = memoAlcance.get(arquivo);
  if (pronto) return pronto;
  const vistos = new Set<string>();
  const pilha = [arquivo];
  while (pilha.length > 0) {
    const atual = pilha.pop()!;
    if (vistos.has(atual)) continue;
    vistos.add(atual);
    for (const spec of importsDeValor(atual)) {
      const alvo = resolverModulo(spec, atual);
      if (alvo && !vistos.has(alvo)) pilha.push(alvo);
    }
  }
  memoAlcance.set(arquivo, vistos);
  return vistos;
}
