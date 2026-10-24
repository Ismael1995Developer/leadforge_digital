/**
 * Remove recursivamente chaves sensíveis (token/secret/password) da resposta
 * bruta da Meta Graph API antes de logar/persistir (SocialPublicationJobEvent.
 * metadata) — defesa extra, mesmo que a API normalmente não devolva
 * credenciais nessas respostas. Função pura.
 */

const SENSITIVE_KEY_RE = /token|secret|password/i;
const MAX_DEPTH = 10;

export function sanitizeMetaResponse(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[profundidade máxima excedida]";
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeMetaResponse(v, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key)
        ? "[redacted]"
        : sanitizeMetaResponse(v, depth + 1);
    }
    return out;
  }
  return value;
}
