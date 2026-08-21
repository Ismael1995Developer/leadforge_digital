/**
 * Middleware — composição de DOIS concerns num único arquivo (Next.js só
 * permite um middleware por app):
 *
 * 1. Guarda de sessão do painel (`/dashboard/*`) — PRÉ-EXISTENTE, via
 *    `NextAuth(authConfig).auth`. Preservada tal como estava: a decisão de
 *    exigir login continua 100% em `authConfig.callbacks.authorized`
 *    (src/auth.config.ts) — este arquivo não duplica essa lógica.
 *
 * 2. Domínio white-label de Tickets (evolução do módulo Tickets) — um host
 *    configurado em `TICKETS_WHITE_LABEL_HOSTS` (src/lib/spaces/config.ts —
 *    allowlist EXPLÍCITA, hostname → espaço, nunca inferida do request) é
 *    reescrito internamente pra `/abrir-chamado/[espaço]` — REWRITE, nunca
 *    redirect: a URL no navegador do visitante continua no domínio próprio
 *    (ex.: chamados.myfamilybrasil.com.br), nunca muda pra
 *    leadforgedigital.com.br.
 *
 *    Nesse host, só passam: os próprios assets do Next (`_next`), os
 *    endpoints públicos que o formulário precisa (`/api/chamados` e o logo
 *    do espaço em `/api/marca`) e a própria rota `/abrir-chamado` (sempre
 *    reescrita pro espaço FIXO do host, nunca o que vier na URL — impede
 *    usar o domínio de um espaço pra abrir o formulário de outro).
 *    QUALQUER outra rota — /dashboard, /api/painel, login administrativo —
 *    devolve 404: allowlist explícita (default-deny), nunca uma lista de
 *    bloqueio que precisa lembrar de toda rota nova. O bloqueio vale MESMO
 *    com uma sessão de admin válida presente (`authConfig.callbacks.
 *    authorized` sempre libera hosts white-label pra chegar até aqui, de
 *    propósito — nunca deixa o NextAuth redirecionar pra /login sozinho
 *    nesse domínio, o que já vazaria a existência do login administrativo).
 *
 *    Um hostname que não está na allowlist (domínio principal do LeadForge,
 *    ou qualquer outro Host arbitrário) passa direto, sem nenhuma reescrita
 *    — comportamento normal do app (item 1 acima continua se aplicando).
 *    Nenhuma lógica aqui decide espaço a partir de host desconhecido.
 *
 * `ticketsWhiteLabelResponse` é exportada separada do middleware composto
 * de propósito: é pura (host+path → resposta, zero dependência de sessão),
 * então os testes (src/middleware.test.ts) chamam ela direto, sem precisar
 * simular JWT/sessão do NextAuth.
 */

import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import { spaceForTicketsHost } from "@/lib/spaces/config";

const ALWAYS_ALLOWED_ON_WHITE_LABEL_HOST = [
  "/_next",
  "/favicon.ico",
  "/robots.txt",
  "/api/chamados",
  "/api/marca/",
];

/** `null` = host não é white-label (deixa o resto do middleware decidir). */
export function ticketsWhiteLabelResponse(
  request: NextRequest,
): NextResponse | null {
  const hostname = (request.headers.get("host") ?? "")
    .split(":")[0]
    .toLowerCase();
  const space = spaceForTicketsHost(hostname);
  if (!space) return null;

  const { pathname } = request.nextUrl;

  if (
    ALWAYS_ALLOWED_ON_WHITE_LABEL_HOST.some(
      (p) => pathname === p || pathname.startsWith(p),
    )
  ) {
    return NextResponse.next();
  }

  if (pathname === "/" || pathname.startsWith("/abrir-chamado")) {
    const url = request.nextUrl.clone();
    url.pathname = `/abrir-chamado/${space}`;
    return NextResponse.rewrite(url);
  }

  // Default-deny: qualquer rota fora da allowlist explícita acima
  // (dashboard, api/painel, login, etc.) fica bloqueada neste host.
  return new NextResponse(null, { status: 404 });
}

const { auth } = NextAuth(authConfig);

export default auth(
  (req) => ticketsWhiteLabelResponse(req) ?? NextResponse.next(),
);

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
