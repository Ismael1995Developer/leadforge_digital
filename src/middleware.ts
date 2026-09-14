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
 * 3. Caminho comercial de Tickets no domínio PRINCIPAL (ex.:
 *    leadforgedigital.com.br/ChamadosMyfamilybrasil) — também REWRITE, pelo
 *    mesmo motivo do item 2: a URL divulgada em material impresso/WhatsApp
 *    precisa continuar visível na barra de endereço. A allowlist de paths
 *    vem de `ticketsVanityPath` (src/lib/spaces/config.ts), nunca do request.
 *
 *    Essa regra roda DEPOIS da de host, de propósito: no host white-label a
 *    política default-deny do item 2 continua valendo palavra por palavra —
 *    lá o formulário já é servido na raiz, e o caminho comercial não abre
 *    nenhuma porta nova naquele domínio.
 *
 * As duas funções são exportadas separadas do middleware composto de
 * propósito: são puras (host+path → resposta, zero dependência de sessão),
 * então os testes (src/middleware.test.ts) chamam elas direto, sem precisar
 * simular JWT/sessão do NextAuth.
 */

import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import {
  spaceForTicketsHost,
  spaceForTicketsVanityPath,
} from "@/lib/spaces/config";

const ALWAYS_ALLOWED_ON_WHITE_LABEL_HOST = [
  "/_next",
  "/favicon.ico",
  "/robots.txt",
  "/api/chamados",
  "/api/marca/",
  // Site key do Turnstile: o formulário de chamado busca ela pra renderizar
  // o desafio. Sem isto o widget não carrega NESTE host e a verificação
  // anti-bot ficaria impossível de passar justamente no domínio público do
  // cliente. Não é segredo — é a chave PÚBLICA (a secreta nunca sai do
  // servidor, ver src/lib/turnstile.ts).
  "/api/turnstile",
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

/**
 * `null` = o path não é um caminho comercial de tickets (deixa o resto do
 * middleware decidir). Nunca redireciona: com casamento case-insensitive, um
 * redirect pra grafia canônica seria exatamente a receita de loop quando a
 * origem e o destino diferem só por maiúsculas.
 */
export function ticketsVanityPathResponse(
  request: NextRequest,
): NextResponse | null {
  const space = spaceForTicketsVanityPath(request.nextUrl.pathname);
  if (!space) return null;

  // `new URL(request.url)` e NÃO `nextUrl.clone()`: o NextURL memoriza a barra
  // final do caminho ORIGINAL e a reaplica ao serializar — com
  // `/ChamadosMyfamilybrasil/`, o `pathname` até parece certo, mas o destino
  // vira `/abrir-chamado/myfamily/`, que o Next (trailingSlash: false) não
  // serve. Uma URL comum não tem essa memória. A query string é preservada.
  const url = new URL(request.url);
  url.pathname = `/abrir-chamado/${space}`;
  return NextResponse.rewrite(url);
}

const { auth } = NextAuth(authConfig);

export default auth(
  (req) =>
    ticketsWhiteLabelResponse(req) ??
    ticketsVanityPathResponse(req) ??
    NextResponse.next(),
);

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
