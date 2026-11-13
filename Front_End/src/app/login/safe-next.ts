/**
 * Destino depois do login (Feature-029.5): só caminhos internos de uma lista
 * fechada — a área do titular (`/conta/…`) e o Flow (`/flow…`). Qualquer outra
 * coisa (URL absoluta, `//host`, `\`, caminho fora da lista) é ignorada, para
 * o login nunca virar redirecionamento aberto.
 */
const ALLOWED_PREFIXES = ["/conta/", "/flow"];

export function safeNextPath(
  raw: string | string[] | null | undefined,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.length > 200) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (/[\\\s]/.test(value) || value.includes("://")) return null;
  return ALLOWED_PREFIXES.some((p) => value.startsWith(p)) ? value : null;
}
