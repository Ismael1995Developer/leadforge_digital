/**
 * Testes do domínio white-label de Tickets — sem Postgres, sem rede: chama
 * `ticketsWhiteLabelResponse()` diretamente com `NextRequest` construídos.
 * Função PURA (host+path → resposta), sem dependência de sessão/NextAuth —
 * por isso testável sem simular JWT (a guarda de sessão do /dashboard em si
 * é a mesma de antes, `authConfig.callbacks.authorized`, não duplicada
 * aqui).
 *
 * Cobre: domínio MyFamily resolve SOMENTE o espaço myfamily; host
 * desconhecido nunca escolhe espaço; domínio white-label não acessa
 * dashboard/API privada; fallback LeadForge (host principal) continua
 * funcionando sem nenhuma reescrita.
 */
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// middleware.ts importa `next-auth` no top-level pra compor a guarda de
// sessão pré-existente do /dashboard — o pacote real quebra a resolução de
// módulo do Vitest (`next-auth/lib/env.js` importa "next/server" de um jeito
// que o Node/Vitest não resolve). `ticketsWhiteLabelResponse` é pura e não
// usa nada do NextAuth — mocka só o suficiente pro arquivo carregar.
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ auth: vi.fn() })),
}));

import { ticketsWhiteLabelResponse } from "./middleware";

const MYFAMILY_HOST = "chamados.myfamilybrasil.com.br";

function req(host: string, path: string): NextRequest {
  return new NextRequest(`http://${host}${path}`, {
    headers: { host },
  });
}

function rewriteTarget(res: Response): string | null {
  return res.headers.get("x-middleware-rewrite");
}

describe("ticketsWhiteLabelResponse — domínio white-label de Tickets", () => {
  it("domínio MyFamily (raiz '/') é reescrito pra /abrir-chamado/myfamily, sem redirect (status não é 3xx)", () => {
    const res = ticketsWhiteLabelResponse(req(MYFAMILY_HOST, "/"));

    expect(res).not.toBeNull();
    expect(res!.status).toBeLessThan(300); // nunca redirect
    const target = rewriteTarget(res!);
    expect(target).toBeTruthy();
    expect(new URL(target as string).pathname).toBe("/abrir-chamado/myfamily");
  });

  it("domínio MyFamily força o espaço myfamily mesmo se a URL pedir outro (/abrir-chamado/marketing)", () => {
    const res = ticketsWhiteLabelResponse(
      req(MYFAMILY_HOST, "/abrir-chamado/marketing"),
    );

    const target = rewriteTarget(res!);
    expect(target).toBeTruthy();
    // NUNCA "marketing" — o espaço vem do HOST, nunca do path pedido.
    expect(new URL(target as string).pathname).toBe("/abrir-chamado/myfamily");
  });

  it("domínio MyFamily bloqueia /dashboard com 404 (nunca deixa passar, nunca redireciona pro form)", () => {
    const res = ticketsWhiteLabelResponse(req(MYFAMILY_HOST, "/dashboard"));
    expect(res!.status).toBe(404);
  });

  it("domínio MyFamily bloqueia /api/painel/tickets com 404", () => {
    const res = ticketsWhiteLabelResponse(
      req(MYFAMILY_HOST, "/api/painel/tickets"),
    );
    expect(res!.status).toBe(404);
  });

  it("domínio MyFamily bloqueia rota de login (/login) com 404", () => {
    const res = ticketsWhiteLabelResponse(req(MYFAMILY_HOST, "/login"));
    expect(res!.status).toBe(404);
  });

  it("domínio MyFamily permite o endpoint público /api/chamados (não bloqueia, não reescreve)", () => {
    const res = ticketsWhiteLabelResponse(req(MYFAMILY_HOST, "/api/chamados"));
    expect(res!.status).toBe(200);
    expect(rewriteTarget(res!)).toBeNull();
  });

  it("domínio MyFamily permite o logo público /api/marca/myfamily/logo", () => {
    const res = ticketsWhiteLabelResponse(
      req(MYFAMILY_HOST, "/api/marca/myfamily/logo"),
    );
    expect(res!.status).toBe(200);
    expect(rewriteTarget(res!)).toBeNull();
  });

  it("domínio MyFamily permite assets do Next (_next/static/...)", () => {
    const res = ticketsWhiteLabelResponse(
      req(MYFAMILY_HOST, "/_next/static/chunk.js"),
    );
    expect(res!.status).toBe(200);
    expect(rewriteTarget(res!)).toBeNull();
  });

  it("host desconhecido/arbitrário NUNCA escolhe espaço nenhum — devolve null (deixa o resto do middleware decidir normalmente)", () => {
    const res = ticketsWhiteLabelResponse(
      req("host-arbitrario-qualquer.com", "/dashboard"),
    );
    expect(res).toBeNull();
  });

  it("host desconhecido acessando /abrir-chamado/myfamily direto devolve null (não é host white-label, sem reescrita forçada)", () => {
    const res = ticketsWhiteLabelResponse(
      req("host-arbitrario-qualquer.com", "/abrir-chamado/myfamily"),
    );
    expect(res).toBeNull();
  });

  it("fallback LeadForge (domínio principal) devolve null pra /dashboard — guarda de sessão normal do middleware composto decide, não esta função", () => {
    const res = ticketsWhiteLabelResponse(
      req("leadforgedigital.com.br", "/dashboard"),
    );
    expect(res).toBeNull();
  });

  it("fallback LeadForge devolve null pra /api/painel (não é o host white-label)", () => {
    const res = ticketsWhiteLabelResponse(
      req("leadforgedigital.com.br", "/api/painel/tickets"),
    );
    expect(res).toBeNull();
  });

  it("host com porta (ex.: localhost:3000) é normalizado antes de checar a allowlist — devolve null (não está na allowlist)", () => {
    const res = ticketsWhiteLabelResponse(req("localhost:3000", "/dashboard"));
    expect(res).toBeNull();
  });
});
