import { describe, expect, it } from "vitest";

import { metricAmountLabel, moduleLabel } from "./labels";

describe("metricAmountLabel (033.B4)", () => {
  it("usa o singular só quando a quantidade é 1", () => {
    expect(metricAmountLabel("Usuários", 1)).toBe("Usuário");
    expect(metricAmountLabel("Usuários", 50)).toBe("Usuários");
    expect(metricAmountLabel("Processos ativos", 1)).toBe("Processo ativo");
    expect(metricAmountLabel("Processos ativos", 50)).toBe("Processos ativos");
  });
  it("rótulo desconhecido passa como veio", () => {
    expect(metricAmountLabel("Armazenamento", 1)).toBe("Armazenamento");
  });
  it("módulo do Legispro tem nome, não a chave crua", () => {
    expect(moduleLabel("jur.processos")).toBe("Processos");
  });
});
