import { describe, it, expect } from "vitest";
import { coBrandHeaderHtml } from "./co-brand";

const BASE = {
  spaceName: "LeadForge Digital",
  spaceLogoUrl: null as string | null,
  clientName: null as string | null,
  clientLogoUrl: null as string | null,
};

describe("coBrandHeaderHtml", () => {
  it("sem nenhum logo: fallback idêntico ao cabeçalho de sempre (nome do Space em texto)", () => {
    const html = coBrandHeaderHtml(BASE);
    expect(html).toContain("LeadForge Digital");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("parceria");
  });

  it("logo do Space presente: renderiza <img>, não mais o texto puro", () => {
    const html = coBrandHeaderHtml({
      ...BASE,
      spaceLogoUrl: "https://leadforgedigital.com.br/api/marca/marketing/logo",
    });
    expect(html).toContain(
      '<img src="https://leadforgedigital.com.br/api/marca/marketing/logo"',
    );
    expect(html).toContain('alt="LeadForge Digital"');
  });

  it("cliente vinculado sem logo próprio: selo de parceria só em texto, sem <img> do cliente", () => {
    const html = coBrandHeaderHtml({ ...BASE, clientName: "Padaria do Zé" });
    expect(html).toContain("Em parceria com");
    expect(html).toContain("<strong>Padaria do Zé</strong>");
    expect(html).not.toContain("<img");
  });

  it("cliente com logo: selo de parceria com <img> pequeno, logo do Space continua em destaque", () => {
    const html = coBrandHeaderHtml({
      spaceName: "LeadForge Digital",
      spaceLogoUrl: "https://x.test/api/marca/marketing/logo",
      clientName: "Padaria do Zé",
      clientLogoUrl: "https://x.test/api/public/clientes/c1/logo",
    });
    // Logo do Space: 36px, em destaque.
    expect(html).toContain('height="36"');
    // Selo do cliente: 16px, secundário — visivelmente menor.
    expect(html).toContain(
      '<img src="https://x.test/api/public/clientes/c1/logo"',
    );
    expect(html).toContain('height="16"');
    expect(html.indexOf("api/marca/marketing/logo")).toBeLessThan(
      html.indexOf("api/public/clientes/c1/logo"),
    );
  });

  it("sem clientName: nunca renderiza selo de parceria, mesmo com clientLogoUrl presente (nunca deveria acontecer, mas não pode quebrar)", () => {
    const html = coBrandHeaderHtml({
      ...BASE,
      clientLogoUrl: "https://x.test/logo.png",
    });
    expect(html).not.toContain("parceria");
    expect(html).not.toContain("https://x.test/logo.png");
  });

  it("escapa HTML de spaceName/clientName — nunca interpola tag crua", () => {
    const html = coBrandHeaderHtml({
      spaceName: "<script>alert(1)</script>",
      spaceLogoUrl: null,
      clientName: '"><img src=x onerror=alert(1)>',
      clientLogoUrl: null,
    });
    expect(html).not.toContain("<script>");
    // O ataque depende de fechar a tag com `>` cru — escapado, "onerror=..."
    // vira texto inerte dentro de <strong>, nunca um atributo de <img> real.
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
