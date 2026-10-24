/**
 * Normalização e validação de CC da Central de E-mails por Space.
 *
 * Mesma disciplina de `validateNewTicketEmail` (Tickets): um endereço por
 * item, sem lista embutida, sem CR/LF (header injection). Máximo 2 na UI;
 * o banco guarda array.
 */

import { BadRequestError } from "@backend/lib/api";

/** Um endereço só — sem espaço/vírgula/ponto-e-vírgula/aspas/angle brackets. */
const EMAIL_SHAPE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/;
const MAX_EMAIL_LENGTH = 254;
/** Teto da UI nesta etapa — o banco aceita array, a API corta em 2. */
export const MAX_SPACE_EMAIL_CC = 2;

function rejectInjection(raw: string): void {
  if (/[\r\n\u0000]/.test(raw) || /%0[ad]/i.test(raw)) {
    throw new BadRequestError(
      "Endereço de cópia inválido: não pode conter quebra de linha.",
    );
  }
}

/**
 * Normaliza um único CC (trim + lowercase) ou lança. Vazio após trim = null
 * (slot limpo), nunca string vazia no array.
 */
export function normalizeCcEmail(raw: string): string | null {
  rejectInjection(raw);
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(value)) {
    throw new BadRequestError("Informe um e-mail de cópia válido.");
  }
  return value;
}

/**
 * Lista de CCs a partir do body da API. Aceita `string[]` (preferido) ou
 * até dois campos soltos. Rejeita > 2, inválidos e duplicatas.
 */
export function normalizeCcEmails(raw: unknown): string[] {
  let list: unknown[];
  if (raw === undefined || raw === null) {
    list = [];
  } else if (Array.isArray(raw)) {
    list = raw;
  } else {
    throw new BadRequestError("ccEmails deve ser uma lista de e-mails.");
  }
  if (list.length > MAX_SPACE_EMAIL_CC) {
    throw new BadRequestError(
      `Informe no máximo ${MAX_SPACE_EMAIL_CC} e-mails em cópia.`,
    );
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string") {
      throw new BadRequestError("Cada cópia deve ser um e-mail em texto.");
    }
    const email = normalizeCcEmail(item);
    if (!email) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** Remove do CC qualquer endereço que já esteja no TO (comparação lowercase). */
export function subtractToFromCc(
  cc: readonly string[],
  to: string | readonly string[],
): string[] {
  const tos = (Array.isArray(to) ? to : [to])
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const block = new Set(tos);
  return cc.filter((c) => !block.has(c));
}
