/**
 * Feature-076.3 — trava estrutural: o modo que concede teste SEM registro
 * (`TRIAL_CLAIMS_UNTRACKED_FOR_TESTS`) só existe para testes de outras
 * features. Nenhum arquivo de produção pode usá-lo; senão a regra "sem
 * registro, sem teste" teria uma porta lateral.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { SOURCE_ROOTS } from "../../../../test/source-roots";

const ALLOWED = new Set([
  // Define o modo.
  "Back_end/src/lib/saas-signup/trial-claim-store.ts",
]);
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;
const SOURCE = /\.(ts|tsx|js|mjs)$/;

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (SOURCE.test(name)) out.push(path);
  }
}

describe("076.3 modo de teste sem registro", () => {
  it("nenhum arquivo de produção usa TRIAL_CLAIMS_UNTRACKED_FOR_TESTS nem o modo", () => {
    const files: string[] = [];
    for (const root of [...SOURCE_ROOTS, "scripts"]) {
      try {
        walk(root, files);
      } catch {
        // raiz ausente neste checkout
      }
    }
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.filter((f) => {
      if (TEST_FILE.test(f) || ALLOWED.has(f)) return false;
      const text = readFileSync(f, "utf8");
      return (
        text.includes("TRIAL_CLAIMS_UNTRACKED_FOR_TESTS") ||
        text.includes("untracked_for_tests")
      );
    });
    expect(offenders).toEqual([]);
  });
});
