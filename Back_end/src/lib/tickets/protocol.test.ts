import { describe, expect, it } from "vitest";
import { displayProtocol, formatProtocol, parseProtocol } from "./protocol";

describe("formatProtocol", () => {
  it("usa o padrão pedido: OS-ANO-NNNNNN", () => {
    expect(formatProtocol(2026, 123)).toBe("OS-2026-000123");
  });

  it("preenche com zeros à esquerda até 6 dígitos", () => {
    expect(formatProtocol(2026, 1)).toBe("OS-2026-000001");
    expect(formatProtocol(2026, 999999)).toBe("OS-2026-999999");
  });

  it("não trunca quando o ano estoura os 6 dígitos", () => {
    // Preferir um número mais longo a reiniciar e colidir com um já emitido.
    expect(formatProtocol(2026, 1000000)).toBe("OS-2026-1000000");
  });
});

describe("parseProtocol", () => {
  it("lê de volta o que formatou", () => {
    expect(parseProtocol("OS-2026-000123")).toEqual({ year: 2026, seq: 123 });
  });

  it("aceita minúsculas e espaços — é número ditado ao telefone", () => {
    expect(parseProtocol("  os-2026-000123 ")).toEqual({
      year: 2026,
      seq: 123,
    });
  });

  it("recusa o que é só PARECIDO, nunca adivinha", () => {
    for (const ruim of [
      "OS-2026-123", // dígitos de menos
      "OS-26-000123", // ano curto
      "MF-0001", // o código interno, que é outra coisa
      "OS-2026-000000", // sequencial zero não existe
      "OS2026000123",
      "",
    ]) {
      expect(parseProtocol(ruim)).toBeNull();
    }
  });
});

describe("displayProtocol", () => {
  it("mostra o protocolo quando existe", () => {
    expect(
      displayProtocol({ protocol: "OS-2026-000123", code: "MF-0001" }),
    ).toBe("OS-2026-000123");
  });

  it("cai no código interno para ticket anterior ao backfill", () => {
    // Compatibilidade histórica: e-mails antigos citam MF-0001, e mostrar
    // vazio seria pior do que mostrar o número que a pessoa tem em mãos.
    expect(displayProtocol({ protocol: null, code: "MF-0001" })).toBe(
      "MF-0001",
    );
    expect(displayProtocol({ code: "MF-0007" })).toBe("MF-0007");
  });
});
