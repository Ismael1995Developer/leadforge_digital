/**
 * Destino depois do login (Feature-029.5): só caminhos internos de uma lista
 * fechada — a área do titular (`/conta/…`) e o Flow (`/flow…`). Qualquer outra
 * coisa (URL absoluta, `//host`, `\`, caminho fora da lista) é ignorada, para
 * o login nunca virar redirecionamento aberto.
 */
import { LEGISPRO_ENTRY_PATH } from "@backend/lib/auth/social/cookies";

const ALLOWED_PREFIXES = ["/conta/", "/flow"];

/**
 * Feature-076.8: a ponte "Entrar com LeadForge" do LegisPro. Caminho exato
 * (sem prefixo, sem query): a rota emite o acesso só para o titular da sessão.
 * A constante mora no módulo do login social (Bug-047), que também a usa.
 */
export { LEGISPRO_ENTRY_PATH };
const ALLOWED_EXACT: readonly string[] = [LEGISPRO_ENTRY_PATH];

export function safeNextPath(
  raw: string | string[] | null | undefined,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.length > 200) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (/[\\\s]/.test(value) || value.includes("://")) return null;
  return ALLOWED_PREFIXES.some((p) => value.startsWith(p)) ||
    ALLOWED_EXACT.includes(value)
    ? value
    : null;
}

/**
 * Vai ao destino depois do login. Rota do servidor (`/api/…`, a ponte do
 * LegisPro, que redireciona para outro domínio) pede navegação completa; o
 * resto segue pelo roteador do Next.
 */
export function goAfterLogin(
  router: { push: (href: string) => void },
  path: string,
): void {
  if (path.startsWith("/api/")) window.location.assign(path);
  else router.push(path);
}
