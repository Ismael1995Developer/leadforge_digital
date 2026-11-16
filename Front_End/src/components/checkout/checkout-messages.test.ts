import { describe, expect, it } from "vitest";
import { checkoutErrorMessage, MASTER_MESSAGE } from "./checkout-messages";

describe("mensagens do checkout (Feature-036)", () => {
  it("Master recebe a explicação de que está na conta Master", () => {
    expect(checkoutErrorMessage({ status: 403, code: "ACCOUNT_BLOCKED" })).toBe(
      MASTER_MESSAGE,
    );
    expect(MASTER_MESSAGE).toMatch(/conta Master/);
    expect(MASTER_MESSAGE).not.toMatch(/gerenciada pelo titular/);
  });

  it("409 de cotação, 429 com Retry-After e rede caída têm texto próprio", () => {
    expect(checkoutErrorMessage({ status: 409 })).toMatch(/cotação/);
    expect(checkoutErrorMessage({ status: 429, retryAfterSeconds: 17 })).toBe(
      "Muitas tentativas. Tente de novo em 17 s.",
    );
    expect(checkoutErrorMessage({ status: 0 })).toMatch(/conexão/);
  });

  it("validação (CPF/CNPJ, CEP) e Turnstile usam a mensagem do servidor", () => {
    expect(checkoutErrorMessage({ status: 400, error: "CPF inválido." })).toBe(
      "CPF inválido.",
    );
    expect(
      checkoutErrorMessage({
        status: 403,
        code: "TURNSTILE_EXPIRED",
        error: "A verificação de segurança expirou. Confirme de novo e envie.",
      }),
    ).toMatch(/expirou/);
  });

  it("2FA depois do primeiro pagamento explica por que", () => {
    expect(
      checkoutErrorMessage({ status: 403, code: "TWO_FACTOR_REQUIRED" }),
    ).toMatch(/já pagou antes/);
  });
});
