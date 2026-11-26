/**
 * Testes do caminho comercial de Tickets — sem Postgres, sem rede: chama
 * `ticketsVanityPathResponse()` diretamente com `NextRequest` construídos.
 * Função PURA (path → resposta), sem dependência de sessão/NextAuth — por
 * isso testável sem simular JWT (a guarda de sessão do /dashboard em si é
 * `authConfig.callbacks.authorized`, não duplicada aqui).
 *
 * Cobre: a URL comercial serve o formulário por rewrite em qualquer grafia;
 * a rota canônica segue intacta; nada além do caminho configurado é
 * capturado; e NENHUMA decisão depende do Host (o roteamento white-label por
 * domínio próprio foi removido — o formulário mora só no domínio LeadForge).
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// middleware.ts importa `next-auth` no top-level pra compor a guarda de
// sessão pré-existente do /dashboard — o pacote real quebra a resolução de
// módulo do Vitest (`next-auth/lib/env.js` importa "next/server" de um jeito
// que o Node/Vitest não resolve). `ticketsVanityPathResponse` é pura e não
// usa nada do NextAuth — mocka só o suficiente pro arquivo carregar.
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ auth: vi.fn() })),
}));

import {
  adultPendingResponse,
  publicMarketingCacheResponse,
  signupDashboardRedirect,
  ticketsVanityPathResponse,
  waitlistEmbedResponse,
} from "./middleware";
import { PUBLIC_PAGE_CACHE } from "@/lib/public-cache";

const MAIN_HOST = "leadforgedigital.com.br";
const WWW_HOST = "www.leadforgedigital.com.br";
const VANITY = "/ChamadosMyfamilybrasil";

function req(host: string, path: string): NextRequest {
  return new NextRequest(`http://${host}${path}`, {
    headers: { host },
  });
}

function rewriteTarget(res: Response): string | null {
  return res.headers.get("x-middleware-rewrite");
}

describe("ticketsVanityPathResponse — caminho comercial no domínio LeadForge", () => {
  it("/ChamadosMyfamilybrasil serve o formulário MyFamily por REWRITE (a URL divulgada continua visível)", () => {
    const res = ticketsVanityPathResponse(req(MAIN_HOST, VANITY));

    expect(res).not.toBeNull();
    expect(res!.status).toBeLessThan(300); // nunca redirect
    const target = rewriteTarget(res!);
    expect(target).toBeTruthy();
    expect(new URL(target as string).pathname).toBe("/abrir-chamado/myfamily");
  });

  it("funciona igual no www", () => {
    const res = ticketsVanityPathResponse(req(WWW_HOST, VANITY));
    expect(new URL(rewriteTarget(res!) as string).pathname).toBe(
      "/abrir-chamado/myfamily",
    );
  });

  it.each([
    ["/chamadosmyfamilybrasil", "tudo minúsculo"],
    ["/CHAMADOSMYFAMILYBRASIL", "tudo maiúsculo"],
    ["/ChamadosMyFamilyBrasil", "camel case diferente do divulgado"],
    ["/ChamadosMyfamilybrasil/", "com barra final"],
  ])(
    "aceita a grafia %s (%s) sem redirect — redirect com case variável é receita de loop",
    (path) => {
      const res = ticketsVanityPathResponse(req(MAIN_HOST, path));

      expect(res).not.toBeNull();
      expect(res!.status).toBeLessThan(300);
      // Compara a URL INTEIRA, não só o pathname: o NextURL memoriza a barra
      // final da origem e a reaplica ao serializar, então um destino
      // `/abrir-chamado/myfamily/` passaria despercebido olhando só o
      // pathname — e o Next (trailingSlash: false) não serviria essa rota.
      expect(rewriteTarget(res!)).toBe(
        `http://${MAIN_HOST}/abrir-chamado/myfamily`,
      );
    },
  );

  it("preserva a query string na reescrita (utm de campanha não pode sumir)", () => {
    const res = ticketsVanityPathResponse(
      req(MAIN_HOST, `${VANITY}?utm_source=cartao`),
    );
    expect(rewriteTarget(res!)).toBe(
      `http://${MAIN_HOST}/abrir-chamado/myfamily?utm_source=cartao`,
    );
  });

  it("a rota canônica /abrir-chamado/myfamily continua intacta (esta regra não a toca)", () => {
    const res = ticketsVanityPathResponse(
      req(MAIN_HOST, "/abrir-chamado/myfamily"),
    );
    expect(res).toBeNull();
  });

  it("caminho parecido mas diferente não é capturado", () => {
    expect(
      ticketsVanityPathResponse(req(MAIN_HOST, "/ChamadosMyfamilybrasil2")),
    ).toBeNull();
    expect(
      ticketsVanityPathResponse(req(MAIN_HOST, "/ChamadosMyfamily")),
    ).toBeNull();
    expect(
      ticketsVanityPathResponse(
        req(MAIN_HOST, "/ChamadosMyfamilybrasil/extra"),
      ),
    ).toBeNull();
  });

  it("a home NUNCA é capturada — a raiz não é caminho comercial de espaço nenhum", () => {
    expect(ticketsVanityPathResponse(req(MAIN_HOST, "/"))).toBeNull();
  });

  it.each(["/dashboard", "/api/painel/tickets", "/login"])(
    "não interfere em %s — segue para a guarda de sessão normal",
    (path) => {
      expect(ticketsVanityPathResponse(req(MAIN_HOST, path))).toBeNull();
    },
  );
});

describe("nenhuma decisão depende do Host (roteamento white-label removido)", () => {
  // Guarda de regressão: enquanto existiu domínio próprio, o Host escolhia
  // espaço e aplicava uma política default-deny própria. Isso saiu. Um Host
  // arbitrário não pode voltar a mudar NADA — nem ganhar acesso, nem perder.
  it.each([
    "chamados.myfamilybrasil.com.br",
    "host-arbitrario-qualquer.com",
    "localhost:3000",
  ])("host %s não recebe tratamento especial em rota privada", (host) => {
    expect(ticketsVanityPathResponse(req(host, "/dashboard"))).toBeNull();
    expect(ticketsVanityPathResponse(req(host, "/login"))).toBeNull();
    expect(
      ticketsVanityPathResponse(req(host, "/api/painel/tickets")),
    ).toBeNull();
  });

  it("a raiz de um host qualquer NÃO vira mais formulário de chamado", () => {
    // Antes, a raiz do domínio próprio era reescrita pro formulário. Agora só
    // o caminho comercial faz isso, em qualquer domínio que sirva o app.
    expect(
      ticketsVanityPathResponse(req("chamados.myfamilybrasil.com.br", "/")),
    ).toBeNull();
  });

  it("o caminho comercial funciona em qualquer host que sirva o app (a regra é de PATH)", () => {
    const res = ticketsVanityPathResponse(req("localhost:3000", VANITY));
    expect(new URL(rewriteTarget(res!) as string).pathname).toBe(
      "/abrir-chamado/myfamily",
    );
  });
});

describe("signupDashboardRedirect", () => {
  const savedBase = process.env.NEXT_PUBLIC_BASE_URL;
  const savedAuth = process.env.AUTH_URL;
  const savedNext = process.env.NEXTAUTH_URL;

  afterEach(() => {
    if (savedBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
    else process.env.NEXT_PUBLIC_BASE_URL = savedBase;
    if (savedAuth === undefined) delete process.env.AUTH_URL;
    else process.env.AUTH_URL = savedAuth;
    if (savedNext === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = savedNext;
  });

  it("manda a conta do cadastro para a origem autorizada", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    const res = signupDashboardRedirect(
      true,
      req(MAIN_HOST, "/dashboard/financeiro"),
    );
    expect(res?.status).toBeGreaterThanOrEqual(300);
    expect(res?.status).toBeLessThan(400);
    expect(res?.headers.get("location")).toBe(
      "https://leadforgedigital.com.br/cadastro/painel",
    );
  });

  it("não troca o loopback pela origem interna nem por um Host alheio", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    const request = new NextRequest("http://localhost:3000/dashboard", {
      headers: { host: "127.0.0.1:3108" },
    });
    const local = signupDashboardRedirect(true, request);
    expect(local?.headers.get("location")).toBe(
      "http://127.0.0.1:3108/cadastro/painel",
    );
    const foreign = signupDashboardRedirect(
      true,
      req("evil.example", "/dashboard"),
    );
    expect(foreign?.headers.get("location")).toBe(
      "https://leadforgedigital.com.br/cadastro/painel",
    );
    expect(foreign?.headers.get("location")).not.toContain("evil.example");
  });

  it("sem origem configurada, Host alheio não redireciona", () => {
    delete process.env.NEXT_PUBLIC_BASE_URL;
    delete process.env.AUTH_URL;
    delete process.env.NEXTAUTH_URL;
    const res = signupDashboardRedirect(
      true,
      req("evil.example", "/dashboard"),
    );
    expect(res?.status).toBe(404);
    expect(res?.headers.get("location")).toBeNull();
  });

  it("não desvia a conta da agência nem uma rota fora do painel", () => {
    expect(
      signupDashboardRedirect(false, req(MAIN_HOST, "/dashboard")),
    ).toBeNull();
    expect(
      signupDashboardRedirect(true, req(MAIN_HOST, "/cadastro")),
    ).toBeNull();
  });
});

describe("adultPendingResponse (Feature-049.4)", () => {
  const savedBase = process.env.NEXT_PUBLIC_BASE_URL;

  afterEach(() => {
    if (savedBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
    else process.env.NEXT_PUBLIC_BASE_URL = savedBase;
  });

  it("sem pendência não interfere", () => {
    expect(
      adultPendingResponse(false, req(MAIN_HOST, "/dashboard")),
    ).toBeNull();
  });

  it("página do painel vai para a tela de completar na origem conhecida", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    const res = adultPendingResponse(true, req(MAIN_HOST, "/dashboard/crm"));
    expect(res?.headers.get("location")).toBe(
      "https://leadforgedigital.com.br/conta/completar-cadastro?next=%2Fdashboard%2Fcrm",
    );
  });

  it("API do painel responde 403 com a orientação", async () => {
    const res = adultPendingResponse(true, req(MAIN_HOST, "/api/painel/crm"));
    expect(res?.status).toBe(403);
    expect(await res?.json()).toEqual({
      error:
        "Complete seu cadastro (data de nascimento e declaração de maioridade) para continuar.",
    });
  });

  it("a tela de completar e a API de completar passam", () => {
    expect(
      adultPendingResponse(true, req(MAIN_HOST, "/conta/completar-cadastro")),
    ).toBeNull();
    expect(
      adultPendingResponse(true, req(MAIN_HOST, "/api/auth/maioridade")),
    ).toBeNull();
  });
});

describe("waitlistEmbedResponse (Feature-058.5)", () => {
  const embedReq = (slug: string) =>
    req(MAIN_HOST, `/lista-espera/${slug}/embed`);
  const stubOrigins = (origins: unknown, ok = true) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok, json: async () => ({ origins }) })),
    );

  afterEach(() => vi.unstubAllGlobals());

  it("só a página de embed é tratada", async () => {
    expect(
      await waitlistEmbedResponse(req(MAIN_HOST, "/lista-espera/x")),
    ).toBeNull();
    expect(
      await waitlistEmbedResponse(req(MAIN_HOST, "/dashboard")),
    ).toBeNull();
  });

  it("monta o frame-ancestors com as origens da lista", async () => {
    stubOrigins(["https://a.com.br", "https://b.com.br"]);
    const res = await waitlistEmbedResponse(embedReq("mod-a"));
    expect(res!.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'self' https://a.com.br https://b.com.br",
    );
  });

  it("descarta valor inseguro vindo da consulta (injeção de diretiva)", async () => {
    stubOrigins([
      "https://ok.com",
      "https://x.com; script-src *",
      "http://x.com",
    ]);
    const res = await waitlistEmbedResponse(embedReq("mod-b"));
    expect(res!.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'self' https://ok.com",
    );
  });

  it("consulta falhou ou lista sem origens: só o próprio site", async () => {
    stubOrigins([], false);
    const res = await waitlistEmbedResponse(embedReq("mod-c"));
    expect(res!.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'self'",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("rede");
      }),
    );
    const res2 = await waitlistEmbedResponse(embedReq("mod-d"));
    expect(res2!.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'self'",
    );
  });
});

describe("cache público das páginas de marketing", () => {
  it("a home sai com o header que a Cloudflare pode guardar", () => {
    const res = publicMarketingCacheResponse(
      new NextRequest("https://leadforgedigital.com.br/"),
    );
    expect(res).not.toBeNull();
    expect(res!.headers.get("cache-control")).toBe(PUBLIC_PAGE_CACHE);
    expect(PUBLIC_PAGE_CACHE).toBe(
      "public, s-maxage=300, stale-while-revalidate=600",
    );
    expect(res!.headers.get("set-cookie")).toBeNull();
  });

  it("serviço, produto e a LP de anúncio também", () => {
    for (const path of [
      "/servicos/gestor-trafego",
      "/produtos/crm",
      "/crm-whatsapp-ia",
      "/crm-whatsapp-ia-lp",
      "/atendimento/rs",
    ]) {
      const res = publicMarketingCacheResponse(
        new NextRequest(`https://leadforgedigital.com.br${path}`),
      );
      expect(res!.headers.get("cache-control")).toBe(PUBLIC_PAGE_CACHE);
    }
  });

  it("painel, API, login e resultado com token continuam fora do cache", () => {
    for (const path of [
      "/dashboard",
      "/dashboard/comercial",
      "/api/public/site",
      "/login",
      "/checkout",
      "/cadastro",
      "/conta/plano",
      "/ferramentas/bio-instagram/resultado/abc",
    ]) {
      expect(
        publicMarketingCacheResponse(
          new NextRequest(`https://leadforgedigital.com.br${path}`),
        ),
      ).toBeNull();
    }
  });

  it("POST na home não é cacheável (escrita segue para a sessão)", () => {
    const res = publicMarketingCacheResponse(
      new NextRequest("https://leadforgedigital.com.br/", { method: "POST" }),
    );
    expect(res).toBeNull();
  });
});
