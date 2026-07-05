/**
 * Máscara de moeda BRL para inputs (formata "1.234,56" enquanto digita).
 * Reutilizável em qualquer formulário do painel (Financeiro, Ferramentas, etc.).
 */

/** Formata um número em reais pro texto mascarado (ex.: 1234.5 -> "1.234,50"). */
export function formatCurrencyValue(value: number): string {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Remáscara a partir do que foi digitado, tratando os dígitos como centavos (ex.: "12345" -> "123,45"). */
export function formatCurrencyInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  return formatCurrencyValue(Number(digits) / 100);
}

/** Converte o texto mascarado de volta pro número em reais (ex.: "1.234,56" -> 1234.56). */
export function currencyToNumber(masked: string): number {
  const digits = masked.replace(/\D/g, "");
  return digits ? Number(digits) / 100 : 0;
}
