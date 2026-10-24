import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Os aliases de área (docs/arquitetura-pastas.md) são a única forma de um
// arquivo de uma área importar de outra. Se o tsconfig e o Vitest divergirem,
// o Next compila e o teste quebra (ou o contrário) — este teste pega isso.
describe("aliases de área", () => {
  it("@backend/* resolve para Back_end/src/*", async () => {
    const mod = await import("@backend/lib/spaces/config");
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it("@frontend/* resolve para Front_End/src/*", async () => {
    const mod = await import("@frontend/components/ui/Badge");
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it("@website/* resolve para WebSite/src/*", async () => {
    const mod = await import("@website/components/sections/FAQ");
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it("tsconfig e Vitest apontam para as mesmas pastas", () => {
    const tsconfig = JSON.parse(readFileSync("tsconfig.json", "utf8")) as {
      compilerOptions: { paths: Record<string, string[]> };
    };
    const vitestConfig = readFileSync("vitest.config.ts", "utf8");
    const paths = tsconfig.compilerOptions.paths;
    expect(paths["@backend/*"]).toEqual(["./Back_end/src/*"]);
    expect(paths["@frontend/*"]).toEqual(["./Front_End/src/*"]);
    expect(paths["@website/*"]).toEqual(["./WebSite/src/*"]);
    expect(vitestConfig).toContain('"./Back_end/src"');
    expect(vitestConfig).toContain('"./Front_End/src"');
    expect(vitestConfig).toContain('"./WebSite/src"');
  });
});
