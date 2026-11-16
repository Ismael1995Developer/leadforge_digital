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

/** CPF: ###.###.###-## (cap 11 dígitos). */
export function maskCpf(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** CNPJ: ##.###.###/####-## (cap 14 dígitos). */
export function maskCnpj(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 14);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12)
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/**
 * CPF ou CNPJ BR. Quando `personType` é informado, força o formato certo
 * (PF → CPF, PJ → CNPJ) e o limite de dígitos correspondente — assim trocar o
 * tipo de pessoa muda a máscara na hora. Sem tipo, decide pelo tamanho do que
 * já foi digitado (>11 dígitos vira CNPJ), preservando o comportamento antigo.
 */
export function maskCpfCnpj(value: string, personType?: "PF" | "PJ"): string {
  if (personType === "PF") return maskCpf(value);
  if (personType === "PJ") return maskCnpj(value);
  const d = value.replace(/\D/g, "");
  return d.length <= 11 ? maskCpf(value) : maskCnpj(value);
}

/** "ismael@gmail.com" → "is***@gmail.com" (mostra só o começo do usuário). */
export function maskEmail(value: string): string {
  const email = value.trim();
  const at = email.lastIndexOf("@");
  if (at < 1) return email ? "***" : "";
  const user = email.slice(0, at);
  return `${user.slice(0, Math.min(2, user.length))}***${email.slice(at)}`;
}
