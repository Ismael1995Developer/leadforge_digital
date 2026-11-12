import { describe, expect, it } from "vitest";
import {
  articleCreateSchema,
  articleUpdateSchema,
  cleanText,
} from "./validation";

describe("artigos de ajuda: texto puro", () => {
  it("remove marcas de tag e normaliza quebras de linha", () => {
    expect(cleanText("  <b>Oi</b><script>x()</script>\r\nlinha  ")).toBe(
      "Oix()\nlinha",
    );
  });
  it("não aceita campo vazio depois da limpeza", () => {
    expect(
      articleCreateSchema.safeParse({
        title: "<i></i>",
        category: "a",
        body: "b",
      }).success,
    ).toBe(false);
  });
  it("criação nasce como rascunho e rejeita campo extra", () => {
    const ok = articleCreateSchema.parse({
      title: "T",
      category: "C",
      body: "B",
    });
    expect(ok.published).toBe(false);
    expect(
      articleCreateSchema.safeParse({
        title: "T",
        category: "C",
        body: "B",
        tenantId: "x",
      }).success,
    ).toBe(false);
  });
  it("edição vazia é recusada", () => {
    expect(articleUpdateSchema.safeParse({}).success).toBe(false);
  });
});
