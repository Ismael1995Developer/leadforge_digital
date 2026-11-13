/**
 * Endereço das telas de entrada do Flow e do painel (`/login`, `/cadastro`).
 *
 * Em produção o site e o painel respondem no mesmo domínio, então o caminho
 * relativo basta. Em desenvolvimento o site (Astro) e o painel (Next) rodam em
 * portas diferentes: `PUBLIC_PAINEL_URL` (ex.: http://localhost:3000) completa
 * o caminho. Ausente = relativo, sem mudar nada em produção.
 */
export function painelUrl(path: string): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const base = env?.PUBLIC_PAINEL_URL?.trim().replace(/\/+$/, "") ?? "";
  return `${base}${path}`;
}
