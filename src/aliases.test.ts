import { describe, expect, it } from "vitest";

// Os aliases de área (docs/arquitetura-pastas.md) apontam para os mesmos
// arquivos que "@/..." — a mesma instância de módulo, não uma cópia. Se o alvo
// de um alias mudar sem espelhar no tsconfig e no Vitest, este teste quebra.
describe("aliases de área", () => {
  it("@backend/* resolve para src/lib/*", async () => {
    const porArea = await import("@backend/spaces/config");
    const porRaiz = await import("@/lib/spaces/config");
    expect(porArea).toBe(porRaiz);
  });

  it("@frontend/* resolve para src/components/*", async () => {
    const porArea = await import("@frontend/ui/Badge");
    const porRaiz = await import("@/components/ui/Badge");
    expect(porArea).toBe(porRaiz);
  });

  it("@website/* resolve para src/components/sections/*", async () => {
    const porArea = await import("@website/FAQ");
    const porRaiz = await import("@/components/sections/FAQ");
    expect(porArea).toBe(porRaiz);
  });
});
