/**
 * Teste de arquitetura (B1): transação interativa do SaaS só pelo helper.
 *
 * Em `saas-billing` e `saas-signup` nenhum código de produção chama
 * `$transaction(` direto: o helper `saasTransaction` termina a transação com
 * `SET CONSTRAINTS ALL IMMEDIATE` e é o que impede o falso sucesso no COMMIT.
 * Quem já recebe um `tx` não abre outra transação (e `Prisma.TransactionClient`
 * nem tem `$transaction`). Arquivos de teste ficam de fora de propósito: eles
 * montam fixtures e provocam as próprias falhas.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LIB = join(__dirname, "..");
const DIRS = ["saas-billing", "saas-signup"];
const HELPER = join("saas-billing", "transaction.ts");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sources(full));
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const strip = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("transação interativa do SaaS só pelo helper", () => {
  const files = DIRS.flatMap((dir) => sources(join(LIB, dir)));

  it("há código para conferir", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("nenhum código de produção chama $transaction direto", () => {
    const offenders = files
      .filter((file) => !file.endsWith(HELPER))
      .filter((file) =>
        /\$transaction\s*\(/.test(strip(readFileSync(file, "utf8"))),
      )
      .map((file) => file.slice(LIB.length + 1));
    expect(offenders).toEqual([]);
  });

  it("o helper confere as restrições deferidas como último SQL, depois do callback", () => {
    const code = strip(readFileSync(join(LIB, HELPER), "utf8"));
    const call = code.indexOf("await fn(tx)");
    const check = code.indexOf("SET CONSTRAINTS ALL IMMEDIATE");
    const back = code.indexOf("return result");
    expect(call).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(call);
    expect(back).toBeGreaterThan(check);
  });
});
