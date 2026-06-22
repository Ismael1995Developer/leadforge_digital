/**
 * Máscaras de input (formatação progressiva conforme o usuário digita).
 * Sem dependências externas — apenas formata a string a partir dos dígitos.
 */

/** Telefone/WhatsApp BR: (54) 99999-9999 (celular) ou (54) 9999-9999 (fixo). */
export function maskPhone(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10)
    return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
