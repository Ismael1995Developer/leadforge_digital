/**
 * Bug-039 — o middleware (NextAuth) rodava também nas mídias estáticas de
 * `public/` e gravava os cookies `authjs.*` na resposta de cada imagem; com
 * `Set-Cookie`, o Cloudflare nunca guarda (cf-cache-status: BYPASS), e o cache
 * da Feature-045.13 não tinha efeito. Usa o utilitário oficial do Next que
 * aplica o `matcher` do jeito do servidor.
 */
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it, vi } from "vitest";

// O módulo do middleware importa o NextAuth; aqui só interessa o `config`.
vi.mock("next-auth", () => ({
  default: () => ({ auth: (fn: unknown) => fn }),
}));
vi.mock("@/auth.config", () => ({ authConfig: {} }));

const { config } = await import("./middleware");
const passa = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe("matcher do middleware (Bug-039)", () => {
  it.each([
    "/imgs/crm-whatsapp-ia/poster-funil.png",
    "/brand/logo.svg",
    "/portfolio/case.webp",
    "/icon/whatsapp.svg",
    "/favicon.ico",
    "/favicon-32.png",
    "/apple-touch-icon.png",
    "/og-image.jpg",
    "/logo-leadforge.png",
    "/_next/static/css/a.css",
    "/_next/image?url=%2Fimgs%2Fa.png&w=640&q=75",
  ])("não roda na mídia estática %s (sem Set-Cookie → cacheável)", (url) => {
    expect(passa(url)).toBe(false);
  });

  it.each([
    "/",
    "/dashboard",
    "/dashboard/crm",
    "/api/painel/tarefas",
    "/login",
    "/ChamadosMyfamilybrasil",
    "/crm-whatsapp-ia",
    "/imagens-do-cliente",
  ])("continua rodando em página e API: %s", (url) => {
    expect(passa(url)).toBe(true);
  });
});
