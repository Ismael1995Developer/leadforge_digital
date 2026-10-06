/**
 * Documento de teste sempre GERADO, nunca fixo: um CNPJ "conhecido" pode
 * coincidir com um Client real do banco, e a deduplicação casaria com ele —
 * o cleanup do teste tentaria apagar dado real. Dígitos aleatórios com
 * dígito verificador válido praticamente nunca colidem.
 */
export function randomValidCnpj(): string {
  const base = Array.from({ length: 12 }, () => Math.floor(Math.random() * 10));
  const checkDigit = (digits: number[]): number => {
    const weights =
      digits.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = digits.reduce((acc, d, i) => acc + d * weights[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const dv1 = checkDigit(base);
  const dv2 = checkDigit([...base, dv1]);
  return [...base, dv1, dv2].join("");
}
