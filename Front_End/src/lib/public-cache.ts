/**
 * Cache compartilhado das páginas de marketing.
 *
 * A Cloudflare guarda o HTML por 5 minutos e pode servir a cópia velha
 * por mais 10 enquanto busca a nova. O HTML não pode variar por visitante:
 * estas rotas não passam pelo `auth()`, porque ele grava `Set-Cookie` e a
 * Cloudflare deixa de guardar a resposta.
 */
export const PUBLIC_PAGE_REVALIDATE_SECONDS = 300;

export const PUBLIC_PAGE_CACHE =
  "public, s-maxage=300, stale-while-revalidate=600";

const EXACT = new Set([
  "/",
  "/contato",
  "/sobre",
  "/legispro",
  "/leadforge-flow",
  "/google-ads-mcp",
  "/crm-whatsapp-ia",
  "/crm-whatsapp-ia-lp",
]);

const PREFIXES = [
  "/servicos",
  "/atendimento",
  "/produtos",
  "/portfolio",
  "/politicas",
  "/ferramentas",
  "/crm-whatsapp-ia",
];

/** Página pública igual para todo visitante. Login, painel, API e token ficam de fora. */
export function isPublicMarketingPath(pathname: string): boolean {
  if (pathname.includes("/resultado/")) return false;
  if (EXACT.has(pathname)) return true;
  return PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
