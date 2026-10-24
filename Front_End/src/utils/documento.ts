/**
 * Validação de CPF/CNPJ (dígito verificador). Sem dependências externas.
 * Usado no cadastro de cliente pra impedir gravar documento inválido — um
 * documento com DV errado faz o Mercado Pago recusar o pagamento (Pix/cartão)
 * com `processing_error`. Ver o gateway em `lib/pagamentos/mercadopago.ts`.
 */

/** Valida o dígito verificador de um CPF (aceita com ou sem máscara). */
export function isValidCpf(value: string): boolean {
  const d = value.replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** Valida o dígito verificador de um CNPJ (aceita com ou sem máscara). */
export function isValidCnpj(value: string): boolean {
  const d = value.replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (len: number) => {
    const weights =
      len === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * weights[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

/**
 * Valida o documento conforme o tipo de pessoa. Se `personType` for informado,
 * exige CPF (PF) ou CNPJ (PJ); sem tipo, aceita qualquer um dos dois válido.
 */
export function isValidCpfCnpj(
  value: string,
  personType?: "PF" | "PJ",
): boolean {
  if (personType === "PF") return isValidCpf(value);
  if (personType === "PJ") return isValidCnpj(value);
  return isValidCpf(value) || isValidCnpj(value);
}
