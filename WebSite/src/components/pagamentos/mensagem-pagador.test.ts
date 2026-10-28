import { describe, expect, it } from "vitest";
import { mensagemParaPagador } from "./mensagem-pagador";

describe("mensagemParaPagador", () => {
  it("recusa do banco: troca o código técnico por orientação (caso real do teste)", () => {
    const msg = mensagemParaPagador({
      error: "Não foi possível processar o pagamento.",
      detail: "PAY01M61F5WN62VKN809DR8C66KHT: rejected_by_issuer",
    });
    expect(msg).toBe(
      "O banco emissor recusou o pagamento. Use outro cartão ou fale com o seu banco.",
    );
    expect(msg).not.toMatch(/PAY01|rejected/);
  });

  it("traduz os motivos mais comuns do Mercado Pago", () => {
    expect(mensagemParaPagador({ detail: "x: insufficient_amount" })).toMatch(
      /limite insuficiente/,
    );
    expect(
      mensagemParaPagador({
        detail: "x: cc_rejected_bad_filled_security_code",
      }),
    ).toMatch(/Confira os dados do cartão/);
    expect(mensagemParaPagador({ detail: "x: rejected_high_risk" })).toMatch(
      /por segurança/,
    );
    expect(mensagemParaPagador({ detail: "x: max_attempts_exceeded" })).toMatch(
      /Limite de tentativas/,
    );
  });

  it("código desconhecido: mensagem padrão, nunca o código cru", () => {
    expect(mensagemParaPagador({ detail: "PAY01ABC: algo_novo" })).toBe(
      "Não foi possível processar o pagamento. Tente novamente ou use outro meio de pagamento.",
    );
  });

  it("sem detail: mantém o texto do nosso backend (já é para o cliente)", () => {
    expect(
      mensagemParaPagador({
        error: "Muitas tentativas. Aguarde alguns segundos.",
      }),
    ).toBe("Muitas tentativas. Aguarde alguns segundos.");
    expect(mensagemParaPagador({})).toMatch(/Não foi possível processar/);
  });
});
