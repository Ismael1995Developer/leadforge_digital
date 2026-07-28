import { describe, it, expect } from "vitest";
import { estadoCobranca, type CobrancaStateInput } from "./gate";

function invoice(
  overrides: Partial<CobrancaStateInput> = {},
): CobrancaStateInput {
  return {
    status: "PENDING",
    chargeSentAt: null,
    chargeError: null,
    ...overrides,
  };
}

describe("estadoCobranca — estados da cobrança no fluxo comercial", () => {
  it("sem fatura, a cobrança nunca foi gerada", () => {
    expect(estadoCobranca(null)).toBe("NAO_GERADA");
    expect(estadoCobranca(undefined)).toBe("NAO_GERADA");
  });

  it("fatura criada mas ainda não enviada está PENDENTE", () => {
    expect(estadoCobranca(invoice())).toBe("PENDENTE");
  });

  it("fatura já enviada ao cliente está EMITIDA", () => {
    expect(estadoCobranca(invoice({ chargeSentAt: new Date() }))).toBe(
      "EMITIDA",
    );
  });

  it("falha de emissão registrada vira ERRO, não PENDENTE", () => {
    expect(estadoCobranca(invoice({ chargeError: "SMTP recusou" }))).toBe(
      "ERRO",
    );
  });

  it("paga e cancelada têm precedência sobre o erro de emissão", () => {
    expect(
      estadoCobranca(invoice({ status: "PAID", chargeError: "erro antigo" })),
    ).toBe("PAGA");
    expect(
      estadoCobranca(
        invoice({ status: "CANCELLED", chargeError: "erro antigo" }),
      ),
    ).toBe("CANCELADA");
  });

  it("uma emissão bem-sucedida depois de um erro volta para EMITIDA", () => {
    // `sendChargeEmail` limpa `chargeError` ao conseguir enviar — sem isso a
    // cobrança ficaria marcada como ERRO para sempre.
    expect(
      estadoCobranca(invoice({ chargeSentAt: new Date(), chargeError: null })),
    ).toBe("EMITIDA");
  });
});
