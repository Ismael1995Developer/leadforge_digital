// @vitest-environment jsdom
/**
 * Links do site público apontam para rotas que o Next serve de fato.
 *
 * Em produção o site é servido pelo Next (`Front_End/src/app`); a página só
 * no Astro (`WebSite/src/pages`) não chega lá. Foi assim que `/legispro`
 * entrou no menu, no rodapé e no sitemap e respondia 404 (Bug-028).
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LEGISPRO_LOGIN_URL } from "@website/utils/painel-url";
import sitemap from "./sitemap";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@website/components/shared/LeadDialogProvider", () => ({
  useLeadDialog: () => ({ open: vi.fn() }),
}));
vi.mock("@website/features/cookies/components", () => ({
  CookiePreferences: () => null,
}));

import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";

// Sob jsdom, `import.meta.url` não é `file:`; o vitest roda da raiz do repo.
const APP_DIR = join(process.cwd(), "Front_End", "src", "app");
const PAGINA = ["page.tsx", "page.ts", "route.ts"];

const ehGrupo = (n: string) => /^\(.+\)$/.test(n);
const ehDinamico = (n: string) => /^\[[^.[\]]+\]$/.test(n);
const ehCatchAll = (n: string) => /^\[{1,2}\.\.\..+\]{1,2}$/.test(n);

function temPagina(dir: string): boolean {
  return PAGINA.some((f) => existsSync(join(dir, f)));
}

/** Resolve o caminho como o App Router: grupo `(x)` é transparente, `[x]`
 *  casa um segmento, `[...x]` casa o resto; pasta `_x` é privada. */
function resolve(dir: string, segs: string[]): boolean {
  const pastas = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
    .map((d) => d.name);
  if (segs.length === 0) {
    if (temPagina(dir)) return true;
    return pastas.some(
      (n) => (ehGrupo(n) || n.startsWith("[[...")) && resolve(join(dir, n), []),
    );
  }
  const [seg, ...resto] = segs;
  return pastas.some((n) => {
    const sub = join(dir, n);
    if (ehGrupo(n)) return resolve(sub, segs);
    if (n === decodeURIComponent(seg)) return resolve(sub, resto);
    if (ehCatchAll(n)) return temPagina(sub);
    if (ehDinamico(n)) return resolve(sub, resto);
    return false;
  });
}

function rotaExiste(caminho: string): boolean {
  const path = caminho.split(/[?#]/)[0];
  return resolve(APP_DIR, path.split("/").filter(Boolean));
}

/** Links internos (caminho começando por "/") renderizados no container. */
function linksInternos(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("a[href]"))
    .map((a) => a.getAttribute("href") ?? "")
    .filter((h) => h.startsWith("/") && !h.startsWith("//"));
}

afterEach(cleanup);

describe("rotas do site público (Bug-028)", () => {
  it("o resolvedor reconhece rota existente e recusa a inexistente", () => {
    expect(rotaExiste("/leadforge-flow")).toBe(true);
    expect(rotaExiste("/login?produto=flow")).toBe(true);
    expect(rotaExiste("/pagina-que-nao-existe-xyz")).toBe(false);
  });

  it("toda URL do sitemap tem página no Next", () => {
    const semPagina = sitemap()
      .map((e) => new URL(e.url).pathname)
      .filter((p) => !rotaExiste(p));
    expect(semPagina).toEqual([]);
  });

  it("nenhum link interno do cabeçalho (com o menu Entrar aberto) ou do rodapé leva a rota inexistente", () => {
    const { container } = render(
      <>
        <HeaderHome />
        <Footer />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Entrar/ }));
    const quebrados = linksInternos(container).filter((h) => !rotaExiste(h));
    expect(quebrados).toEqual([]);
  });

  it("Entrar › Legispro leva direto ao login do Legispro, em link comum na mesma aba", () => {
    render(<HeaderHome />);
    fireEvent.click(screen.getByRole("button", { name: /Entrar/ }));
    const link = screen.getByRole("link", { name: /Legispro/ });
    expect(link).toHaveAttribute("href", LEGISPRO_LOGIN_URL);
    expect(link).toHaveAttribute(
      "href",
      "https://legispro.leadforgedigital.com.br/painel/login",
    );
    expect(link).not.toHaveAttribute("target");
  });
});
