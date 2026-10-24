/**
 * Normalização e hash de dados de usuário para a Meta Conversions API (CAPI).
 * Funções puras — a Meta exige SHA-256 hex de valores normalizados (minúsculo,
 * sem espaço nas pontas) para `em`/`ph`/`fn`/`ln`. Server-only (usa `node:crypto`
 * via `sha256Hex`), mas sem I/O — 100% testável sem rede.
 */
import { sha256Hex } from "@backend/lib/shared/crypto";

// `sha256Hex` em si não é específico de Meta/CAPI — vive em `shared/crypto.ts`
// (reaproveitado também por `lib/clientes/identity.ts`, sem fazer o módulo de
// Clientes depender de Tracking). Reexportado aqui pra nenhum import
// existente (`from "./metaCapiHash"`) precisar mudar.
export { sha256Hex };

export function normalizeEmailForCapi(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed && trimmed.includes("@") ? trimmed : null;
}

export function hashEmailForCapi(
  raw: string | null | undefined,
): string | null {
  const normalized = normalizeEmailForCapi(raw);
  return normalized ? sha256Hex(normalized) : null;
}

/**
 * Gera candidato(s) de telefone BR no formato que a Meta espera para `ph`: só
 * dígitos, com código do país, sem "+"/espaços/traços (ex.: "5551999999999").
 * Devolve mais de um candidato porque o Brasil tem uma ambiguidade real: o 9º
 * dígito do celular pode ou não estar presente na base da Meta dependendo de
 * quando o contato foi cadastrado. Mandar as duas variantes (com e sem o 9)
 * maximiza a chance de correspondência sem risco de falso positivo — é
 * comparação de hash exato, não aproximada.
 */
export function normalizeBrPhoneCandidates(
  raw: string | null | undefined,
): string[] {
  if (!raw) return [];
  const digits = raw.replace(/\D/g, "");
  if (!digits) return [];

  let local: string;
  if (
    digits.startsWith("55") &&
    (digits.length === 12 || digits.length === 13)
  ) {
    // Já veio com DDI — só 12/13 dígitos totais confirmam isso (DDI(2) +
    // DDD(2) + número de 8 ou 9 dígitos). Um número local de 10/11 dígitos
    // com DDD 55 (Santa Maria/RS existe) nunca cai aqui, porque sozinho não
    // teria 12/13 dígitos.
    local = digits.slice(2);
  } else if (digits.length === 10 || digits.length === 11) {
    local = digits;
  } else {
    // Não dá pra inferir DDD com segurança — melhor omitir que adivinhar errado.
    return [];
  }

  const ddd = local.slice(0, 2);
  const rest = local.slice(2); // 8 dígitos (fixo) ou 9 dígitos (celular c/ 9º dígito)

  const candidates = new Set<string>();
  candidates.add(`55${ddd}${rest}`);

  if (rest.length === 9 && rest[0] === "9") {
    candidates.add(`55${ddd}${rest.slice(1)}`); // variante sem o 9º dígito
  } else if (rest.length === 8) {
    candidates.add(`55${ddd}9${rest}`); // variante com o 9º dígito
  }

  return [...candidates];
}

export function hashBrPhoneCandidatesForCapi(
  raw: string | null | undefined,
): string[] {
  return normalizeBrPhoneCandidates(raw).map(sha256Hex);
}

function normalizeNamePartForCapi(part: string | undefined): string | null {
  if (!part) return null;
  const cleaned = part
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "") // remove acentos (ex.: "Jose" -> "jose")
    .replace(/[^a-z]/g, ""); // só letras, como a Meta pede
  return cleaned || null;
}

export function hashNamePartForCapi(
  part: string | null | undefined,
): string | null {
  const normalized = normalizeNamePartForCapi(part ?? undefined);
  return normalized ? sha256Hex(normalized) : null;
}

/** Primeiro e último token do nome, normalizados — nomes do meio são ignorados. */
export function splitNameForCapi(fullName: string | null | undefined): {
  fn: string | null;
  ln: string | null;
} {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { fn: null, ln: null };
  return {
    fn: normalizeNamePartForCapi(parts[0]),
    ln:
      parts.length > 1
        ? normalizeNamePartForCapi(parts[parts.length - 1])
        : null,
  };
}

export function hashNameForCapi(fullName: string | null | undefined): {
  fn: string | null;
  ln: string | null;
} {
  const { fn, ln } = splitNameForCapi(fullName);
  return {
    fn: hashNamePartForCapi(fn),
    ln: hashNamePartForCapi(ln),
  };
}

/** Identificador recorrente, determinístico e não reversível para Event Match Quality. */
export function hashExternalIdForCapi(input: {
  email?: string | null;
  phone?: string | null;
}): string | null {
  const email = normalizeEmailForCapi(input.email);
  if (email) return sha256Hex(`email:${email}`);

  const phone = normalizeBrPhoneCandidates(input.phone)[0];
  return phone ? sha256Hex(`phone:${phone}`) : null;
}
