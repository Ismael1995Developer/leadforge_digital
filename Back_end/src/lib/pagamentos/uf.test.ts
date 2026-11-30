import { describe, expect, it } from "vitest";
import { BR_UFS, toUf } from "./uf";

describe("toUf", () => {
  it("aceita a sigla em qualquer caixa", () => {
    expect(toUf("rs")).toBe("RS");
    expect(toUf(" SP ")).toBe("SP");
  });

  it("converte o nome por extenso, inclusive o de 17 caracteres que o boleto recusou", () => {
    expect("Rio Grande do Sul").toHaveLength(17);
    expect(toUf("Rio Grande do Sul")).toBe("RS");
    expect(toUf("são paulo")).toBe("SP");
    expect(toUf("Mato Grosso do Sul")).toBe("MS");
  });

  it("recusa texto que não é UF", () => {
    expect(toUf("")).toBeUndefined();
    expect(toUf("Brasil")).toBeUndefined();
    expect(toUf("RSS")).toBeUndefined();
  });

  it("cobre as 27 UFs", () => {
    expect(BR_UFS).toHaveLength(27);
    expect(new Set(BR_UFS.map((item) => item.uf)).size).toBe(27);
  });
});
