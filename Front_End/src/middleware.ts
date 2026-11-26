/**
 * Middleware — composição de DOIS concerns num único arquivo (Next.js só
 * permite um middleware por app):
 *
 * 1. Guarda de sessão do painel (`/dashboard/*`) — via
 *    `NextAuth(authConfig).auth`. A decisão de exigir login continua 100% em
 *    `authConfig.callbacks.authorized` (Front_End/src/auth.config.ts) — este arquivo
 *    não duplica essa lógica.
 *
 * 2. Caminho comercial de Tickets (ex.:
 *    leadforgedigital.com.br/ChamadosMyfamilybrasil) — reescrito
 *    internamente pra `/abrir-chamado/[espaço]`. REWRITE, nunca redirect: a
 *    URL divulgada em material impresso/WhatsApp precisa continuar visível
 *    na barra de endereço. A allowlist de paths vem de `ticketsVanityPath`
 *    (Back_end/src/lib/spaces/config.ts — config estática), nunca do request.
 *
 * `ticketsVanityPathResponse` é exportada separada do middleware composto de
 * propósito: é pura (path → resposta, zero dependência de sessão), então os
 * testes (Front_End/src/middleware.test.ts) chamam ela direto, sem simular JWT/sessão.
 *
 * NÃO existe mais roteamento por HOST no caminho comercial. O formulário de
 * chamado mora exclusivamente no domínio do LeadForge. O redirect da conta
 * Free compara o Host com a lista de origens (ou loopback local) e não
 * aceita um Host arbitrário como destino.
 */

import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextFetchEvent, NextMiddleware, NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import { isPublicMarketingPath, PUBLIC_PAGE_CACHE } from "@/lib/public-cache";
import { spaceForTicketsVanityPath } from "@backend/lib/spaces/config";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import {
  ADULT_PENDING_API_MESSAGE,
  adultGate,
} from "@backend/lib/auth/adult-gate";
import {
  SUPPORT_COOKIE,
  supportWriteBlocked,
} from "@backend/lib/saas-master-access/write-guard";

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

/** Conta do cadastro Free não cai no painel operacional da agência.
 * Loopback permanece no host do pedido (o dev não usa a porta interna).
 * Qualquer outro Host só redireciona se estiver na lista de origens.
 */
export function signupDashboardRedirect(
  signup: boolean,
  request: NextRequest,
): NextResponse | null {
  if (!signup || !request.nextUrl.pathname.startsWith("/dashboard")) {
    return null;
  }
  const origin = authorizedRedirectOrigin(request.headers.get("host"));
  if (!origin) return new NextResponse(null, { status: 404 });
  return NextResponse.redirect(new URL("/cadastro/painel", origin));
}

/**
 * Feature-049 (ECA Digital): conta anterior à regra completa data de
 * nascimento e declaração antes de usar o painel. Página autenticada vai
 * para a tela de completar; API do painel responde 403.
 */
export function adultPendingResponse(
  pending: boolean,
  request: NextRequest,
): NextResponse | null {
  const decision = adultGate(
    pending,
    request.nextUrl.pathname,
    request.nextUrl.search,
  );
  if (decision.kind === "forbid") {
    return NextResponse.json(
      { error: ADULT_PENDING_API_MESSAGE },
      { status: 403 },
    );
  }
  if (decision.kind === "redirect") {
    // Mesmo critério de host do redirect da conta Free: só origem conhecida.
    const origin = authorizedRedirectOrigin(request.headers.get("host"));
    if (!origin) return new NextResponse(null, { status: 404 });
    return NextResponse.redirect(new URL(decision.to, origin));
  }
  return null;
}

const { auth } = NextAuth(authConfig);

const SAFE_READ = new Set(["GET", "HEAD"]);

/**
 * HTML de marketing, sem sessão. Não chama `auth()`: ele grava `authjs.*`
 * e a Cloudflare não guarda resposta com `Set-Cookie`.
 */
export function publicMarketingCacheResponse(
  request: NextRequest,
): NextResponse | null {
  if (!SAFE_READ.has(request.method)) return null;
  if (!isPublicMarketingPath(request.nextUrl.pathname)) return null;
  const response = NextResponse.next();
  response.headers.set("Cache-Control", PUBLIC_PAGE_CACHE);
  return response;
}

const EMBED_PATH = /^\/lista-espera\/([a-z0-9-]{1,80})\/embed\/?$/;
const EMBED_TTL_MS = 30_000;
const embedCache = new Map<string, { origins: string[]; at: number }>();

/**
 * Feature-058.5: só a página de embed da lista de espera recebe o
 * `frame-ancestors`, montado com as origens cadastradas NA LISTA (nunca do
 * pedido). Falha ao consultar = só o próprio site. Resultado guardado por 30 s.
 */
export async function waitlistEmbedResponse(
  req: NextRequest,
): Promise<NextResponse | null> {
  const match = EMBED_PATH.exec(req.nextUrl.pathname);
  if (!match) return null;
  const slug = match[1]!;
  const cached = embedCache.get(slug);
  let origins: string[];
  if (cached && Date.now() - cached.at < EMBED_TTL_MS) {
    origins = cached.origins;
  } else {
    try {
      const res = await fetch(
        `${req.nextUrl.origin}/api/public/saas/lista-espera/${slug}/embed-origins`,
        { cache: "no-store" },
      );
      const json = res.ok
        ? ((await res.json()) as { origins?: unknown })
        : { origins: [] };
      origins = Array.isArray(json.origins)
        ? json.origins.filter((o): o is string => typeof o === "string")
        : [];
    } catch {
      origins = [];
    }
    embedCache.set(slug, { origins, at: Date.now() });
  }
  const safe = origins.filter((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o));
  const response = NextResponse.next();
  response.headers.set(
    "Content-Security-Policy",
    `frame-ancestors 'self'${safe.length ? ` ${safe.join(" ")}` : ""}`,
  );
  return response;
}

/**
 * Modo suporte do Master (Feature-030) é somente leitura: com o cookie
 * `lf_support`, qualquer escrita é recusada aqui, antes de rota Next ou de
 * desvio para a API Nest.
 */
export function supportWriteResponse(req: NextRequest): NextResponse | null {
  const blocked = supportWriteBlocked({
    hasSupportCookie: Boolean(req.cookies.get(SUPPORT_COOKIE)?.value),
    method: req.method,
    pathname: req.nextUrl.pathname,
  });
  return blocked
    ? NextResponse.json(
        { error: "Modo suporte: somente leitura." },
        { status: 403 },
      )
    : null;
}

// O `auth()` tem duas formas (middleware e route handler). Sem o recorte,
// o TypeScript escolhe a de rota e recusa o `NextFetchEvent`. Em runtime
// as duas são a mesma função: ela recebe o pedido e o evento.
const sessionMiddleware = auth(async (req) => {
  const embed = await waitlistEmbedResponse(req);
  if (embed) return embed;
  const readOnly = supportWriteResponse(req);
  if (readOnly) return readOnly;
  const vanity = ticketsVanityPathResponse(req);
  if (vanity) return vanity;
  const adultPending = (
    req.auth?.user as { adultPending?: boolean } | undefined
  )?.adultPending;
  const adult = adultPendingResponse(adultPending === true, req);
  if (adult) return adult;
  const signup = (req.auth?.user as { saasSignup?: boolean } | undefined)
    ?.saasSignup;
  const signupRedirect = signupDashboardRedirect(signup === true, req);
  if (signupRedirect) return signupRedirect;
  return NextResponse.next();
}) as unknown as NextMiddleware;

export default function middleware(
  request: NextRequest,
  event: NextFetchEvent,
) {
  const cached = publicMarketingCacheResponse(request);
  if (cached) return cached;
  return sessionMiddleware(request, event);
}

export const config = {
  // Bug-039: fora também as mídias estáticas de `public/`. O `auth()` grava os
  // cookies `authjs.*` em toda resposta que passa por aqui, e resposta com
  // `Set-Cookie` o Cloudflare não guarda (BYPASS). As páginas de marketing
  // saem antes disso, com cache público. Nenhuma regra de sessão vale para
  // os arquivos estáticos.
  matcher: [
    "/((?!_next/static|_next/image|imgs/|brand/|portfolio/|icon/|favicon\\.ico|favicon-32\\.png|favicon-192\\.png|apple-touch-icon\\.png|icon\\.svg|og-image\\.jpg|logo-leadforge\\.png).*)",
  ],
};
