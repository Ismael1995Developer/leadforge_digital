import { describe, expect, it } from "vitest";
import {
  aplicarDesconto,
  centavos,
  conferirPagamento,
  numeroDoData,
  precoMicrogeracao,
  precoPlano,
  valorPagoCobreDevido,
} from "./ultratech-precos";

// Valores iguais aos da calculadora pública do site Ultratech
// (PriceTablePopup.tsx). Se este teste quebrar, a tabela do site e a do
// servidor divergiram.
describe("precoMicrogeracao", () => {
  it("potência inválida ou zero não cobra", () => {
    expect(precoMicrogeracao(0)).toBe(0);
    expect(precoMicrogeracao(-3)).toBe(0);
    expect(precoMicrogeracao(Number.NaN)).toBe(0);
  });

  it("até 7,5 kWp é o valor fixo da faixa inicial", () => {
    expect(precoMicrogeracao(0.5)).toBe(499);
    expect(precoMicrogeracao(7.5)).toBe(499);
  });

  it("acima de 7,5 kWp soma por kWp marginal em cada faixa", () => {
    expect(precoMicrogeracao(10)).toBe(499 + 2.5 * 80);
    expect(precoMicrogeracao(15)).toBe(499 + 7.5 * 80);
    expect(precoMicrogeracao(20)).toBe(499 + 7.5 * 80 + 5 * 70);
    expect(precoMicrogeracao(75)).toBe(
      499 + 7.5 * 80 + 20 * 70 + 25 * 65 + 15 * 90,
    );
    expect(precoMicrogeracao(500)).toBe(
      499 + 7.5 * 80 + 20 * 70 + 25 * 65 + 15 * 90 + 225 * 60 + 200 * 50,
    );
  });

  it("acima de 500 kWp a parte excedente é sob consulta", () => {
    expect(precoMicrogeracao(800)).toBe(precoMicrogeracao(500));
  });

  it("arredonda em centavos", () => {
    expect(precoMicrogeracao(7.83)).toBe(centavos(499 + 0.33 * 80));
  });
});

describe("aplicarDesconto", () => {
  it("aplica percentual", () => {
    expect(aplicarDesconto(1000, 10)).toBe(900);
    expect(aplicarDesconto(499, 15)).toBe(424.15);
  });

  it("sem desconto válido devolve o total", () => {
    expect(aplicarDesconto(499, 0)).toBe(499);
    expect(aplicarDesconto(499, Number.NaN)).toBe(499);
  });

  it("nunca fica negativo", () => {
    expect(aplicarDesconto(499, 150)).toBe(0);
  });
});

describe("precoPlano", () => {
  it("mensal é a mensalidade do site", () => {
    expect(precoPlano("Ultra", "mensal")).toBe(690);
    expect(precoPlano("Power", "mensal")).toBe(1990);
    expect(precoPlano("UltraPower", "mensal")).toBe(4990);
  });

  it("anual é 12 mensalidades com 10% de desconto, arredondado ao real", () => {
    expect(precoPlano("Ultra", "anual")).toBe(Math.round(690 * 12 * 0.9));
    expect(precoPlano("Power", "anual")).toBe(Math.round(1990 * 12 * 0.9));
    expect(precoPlano("UltraPower", "anual")).toBe(Math.round(4990 * 12 * 0.9));
  });
});

describe("valorPagoCobreDevido", () => {
  it("aceita valor igual ou maior", () => {
    expect(valorPagoCobreDevido(499, 499)).toBe(true);
    expect(valorPagoCobreDevido(500, 499)).toBe(true);
  });

  it("tolera 1 centavo de arredondamento", () => {
    expect(valorPagoCobreDevido(498.99, 499)).toBe(true);
  });

  it("recusa valor abaixo do devido", () => {
    expect(valorPagoCobreDevido(1, 499)).toBe(false);
    expect(valorPagoCobreDevido(498.5, 499)).toBe(false);
  });

  it("sem valor devido conhecido não confere", () => {
    expect(valorPagoCobreDevido(1, null)).toBe(true);
    expect(valorPagoCobreDevido(1, undefined)).toBe(true);
    expect(valorPagoCobreDevido(1, 0)).toBe(true);
  });
});

describe("conferirPagamento", () => {
  it("aprovado com valor menor que o devido vai para revisão", () => {
    expect(conferirPagamento({ status: "approved", amount: 1 }, 499)).toEqual({
      status: "in_mediation",
      statusDetail: "valor_divergente",
      divergente: true,
    });
    expect(
      conferirPagamento({ status: "authorized", amount: 10 }, 499).status,
    ).toBe("in_mediation");
  });

  it("aprovado com o valor devido passa como veio", () => {
    expect(
      conferirPagamento(
        { status: "approved", statusDetail: "accredited", amount: 499 },
        499,
      ),
    ).toEqual({
      status: "approved",
      statusDetail: "accredited",
      divergente: false,
    });
  });

  it("status não aprovado não é alterado, mesmo com valor menor", () => {
    expect(
      conferirPagamento({ status: "pending", amount: 1 }, 499).status,
    ).toBe("pending");
    expect(
      conferirPagamento({ status: "rejected", amount: 1 }, 499).status,
    ).toBe("rejected");
  });

  it("registro antigo sem valor devido passa como veio", () => {
    expect(
      conferirPagamento({ status: "approved", amount: 1 }, null).status,
    ).toBe("approved");
  });
});

describe("numeroDoData", () => {
  it("lê número ou texto numérico", () => {
    expect(numeroDoData(499)).toBe(499);
    expect(numeroDoData("499.50")).toBe(499.5);
    expect(numeroDoData("499,50")).toBe(499.5);
  });

  it("ausente ou inválido vira null", () => {
    expect(numeroDoData(undefined)).toBeNull();
    expect(numeroDoData("")).toBeNull();
    expect(numeroDoData("abc")).toBeNull();
  });
});
