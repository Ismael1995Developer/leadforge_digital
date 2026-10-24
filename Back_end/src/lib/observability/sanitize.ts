/**
 * Sanitização do módulo de observabilidade (Fase 7) — aplicada a TUDO antes
 * de qualquer saída (console, banco, futuro arquivo). Duas defesas:
 *
 * 1. Por CHAVE: qualquer campo cujo nome contenha uma das palavras da
 *    lista abaixo (authorization, cookie, password, token, secret — cobre
 *    accessToken/refreshToken/webhookSecret/etc. por substring) tem o VALOR
 *    inteiro substituído, seja lá o que for.
 * 2. Por VALOR: dentro de qualquer string (mensagem, stack, ou valor de
 *    metadata), CPF/CNPJ/e-mail/telefone com formato reconhecível são
 *    mascarados — cobre o caso de alguém interpolar um dado sensível numa
 *    mensagem sem passar por um campo com nome "suspeito".
 *
 * Heurística, não perfeita: os regexes de CPF/CNPJ/telefone casam por
 * FORMATO (não validam dígito verificador), então podem deixar passar um
 * caso incomum ou, mais raramente, mascarar um número que não era PII. É
 * defesa em profundidade, não substituto de nunca logar dado sensível de
 * propósito.
 *
 * Nunca lança — sanitizar não pode ser o motivo de um log se perder.
 */

const DENYLIST_KEY_SUBSTRINGS = [
  "authorization",
  "cookie",
  "password",
  "token", // cobre accessToken, refreshToken, apiToken...
  "secret", // cobre clientSecret, webhookSecret, secrets...
];

const REDACTED = "[REDACTED]";
const UNSERIALIZABLE = "[UNSERIALIZABLE]";
const TRUNCATED = "[TRUNCATED]";
const TRUNCATE_MARKER = "...[TRUNCATED]";

const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_STACK_LINES = 20;

// Limites de tamanho (aprox. em caracteres ~ bytes para texto comum).
const MAX_MESSAGE_LENGTH = 2_000; // ~2 KB
const MAX_METADATA_STRING_LENGTH = 2_000; // ~2 KB por valor string dentro de metadata
const MAX_STACK_LENGTH = 16_000; // ~16 KB, já após corte por linha

/**
 * Trunca uma string. SÓ pode ser chamada depois da máscara de PII/segredo
 * (`sanitizeString`) ter rodado na string INTEIRA — nunca antes. Truncar
 * primeiro cortaria um CPF/CNPJ/e-mail no meio bem no limite de tamanho,
 * deixando um pedaço de dígitos/dado real na sobra sem chance de o regex
 * reconhecer o padrão (já cortado) e mascarar. Mascarando primeiro, o dado
 * sensível vira um marcador curto (“[CPF]” etc.) antes de qualquer corte.
 */
function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return value.slice(0, maxLength) + TRUNCATE_MARKER;
}

function isDeniedKey(key: string): boolean {
  const k = key.toLowerCase();
  return DENYLIST_KEY_SUBSTRINGS.some((s) => k.includes(s));
}

// CNPJ (14 dígitos) precisa vir ANTES de CPF (11 dígitos) — senão o regex de
// CPF casa um pedaço de dentro de um CNPJ e deixa uma máscara parcial.
const CNPJ_RE = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
const CPF_RE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
// Telefone BR: DDD opcional + 8-9 dígitos. Heurístico — pode ocasionalmente
// casar outra sequência numérica de 10-11 dígitos que não seja telefone.
const PHONE_RE = /\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g;

/**
 * Mascara CPF/CNPJ/e-mail/telefone dentro de uma string livre. Sem limite de
 * tamanho — quem grava a saída final (mensagem, metadata, stack) decide o
 * limite certo e trunca DEPOIS de chamar esta função (ver `truncate` acima).
 */
export function sanitizeString(value: string): string {
  try {
    return value
      .replace(CNPJ_RE, "[CNPJ]")
      .replace(CPF_RE, "[CPF]")
      .replace(EMAIL_RE, "[EMAIL]")
      .replace(PHONE_RE, "[PHONE]");
  } catch {
    return TRUNCATED;
  }
}

/** Mensagem de log: mascara e limita a ~2 KB. Usar para `LogInput.message`. */
export function sanitizeMessage(value: string): string {
  return truncate(sanitizeString(value), MAX_MESSAGE_LENGTH);
}

/**
 * Sanitiza recursivamente um valor de contexto: remove por chave, mascara
 * string por formato, limita profundidade/tamanho de array (contra objeto
 * gigante ou payload bruto empurrado sem querer pra dentro de `metadata`).
 */
export function sanitizeContext(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return TRUNCATED;
  if (value == null) return value;

  const t = typeof value;
  if (t === "string")
    return truncate(
      sanitizeString(value as string),
      MAX_METADATA_STRING_LENGTH,
    );
  if (t === "number" || t === "boolean") return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeContext(item, depth + 1));
  }

  if (t === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isDeniedKey(key) ? REDACTED : sanitizeContext(v, depth + 1);
    }
    return out;
  }

  // função, symbol, bigint etc. — não serializa em JSON de qualquer forma.
  return UNSERIALIZABLE;
}

/** Sanitiza e trunca uma stack trace — nunca grava a bruta. */
export function sanitizeStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  const lines = stack.split("\n").slice(0, MAX_STACK_LINES);
  const masked = sanitizeString(lines.join("\n"));
  return truncate(masked, MAX_STACK_LENGTH);
}
