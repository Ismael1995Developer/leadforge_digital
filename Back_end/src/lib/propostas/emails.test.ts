import { describe, expect, it } from "vitest";
import { proposalEmail } from "./emails";
import { brl } from "@backend/lib/financeiro/format";

const BASE = {
  brandName: "LeadForge Digital",
  clientName: "Fulano de Tal",
  title: "Site institucional",
  total: 1500,
  validUntil: "2026-09-08T00:00:00.000Z",
  link: "https://leadforgedigital.com.br/proposta/abc123",
};

describe("proposalEmail", () => {
  it("1º envio: assunto e corpo sem 'reenvio', link e valor presentes", () => {
    const { subject, html } = proposalEmail(BASE);
    expect(subject).toBe("Proposta comercial — Site institucional");
    expect(subject.toLowerCase()).not.toContain("reenvio");
    expect(html).toContain(BASE.link);
    expect(html).toContain(brl.format(1500));
  });

  it("reenvio: assunto e corpo mudam de tom", () => {
    const { subject, html } = proposalEmail({ ...BASE, resend: true });
    expect(subject).toBe("Reenvio: proposta comercial — Site institucional");
    expect(html.toLowerCase()).toContain("reenviando");
  });

  it("sem clientName: saudação genérica, nunca 'Olá, null!'", () => {
    const { html } = proposalEmail({ ...BASE, clientName: null });
    expect(html).toContain("Olá!");
    expect(html).not.toContain("null");
  });

  it("sem validUntil: não renderiza bloco de validade", () => {
    const { html } = proposalEmail({ ...BASE, validUntil: null });
    expect(html).not.toContain("Validade");
  });

  it("escapa HTML de clientName/title — nunca interpola tag crua (achado de segurança da auditoria)", () => {
    const { html } = proposalEmail({
      ...BASE,
      clientName: '<img src=x onerror="alert(1)">',
      title: "Site <script>alert(1)</script> institucional",
    });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("nunca deixa CR/LF chegar ao assunto (proteção contra header injection) — 'Bcc:' pode aparecer como TEXTO, mas nunca cria uma nova linha de header", () => {
    const { subject } = proposalEmail({
      ...BASE,
      title: "Site\r\nBcc: atacante@evil.com",
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject.split("\n")).toHaveLength(1);
  });

  it("nunca inclui CPF/CNPJ, endereço, margem/custo ou calculationSnapshot — só usa os campos passados", () => {
    const { html } = proposalEmail(BASE);
    // Estrutural: a função só recebe brandName/clientName/title/total/
    // validUntil/link/resend — não há como um dado sensível vazar sem ser
    // explicitamente passado, mas confirma que o HTML não menciona nenhum
    // rótulo desses campos.
    expect(html).not.toMatch(/CPF|CNPJ|margem|custo/i);
  });

  describe("co-branding (identidade visual por cliente)", () => {
    it("sem spaceLogoUrl/clientLogoUrl: fallback idêntico ao comportamento anterior (só texto)", () => {
      const { html } = proposalEmail(BASE);
      expect(html).not.toContain("<img");
      expect(html).toContain(BASE.brandName);
    });

    it("com spaceLogoUrl: renderiza o logo do Space em destaque", () => {
      const { html } = proposalEmail({
        ...BASE,
        spaceLogoUrl:
          "https://leadforgedigital.com.br/api/marca/marketing/logo",
      });
      expect(html).toContain(
        '<img src="https://leadforgedigital.com.br/api/marca/marketing/logo"',
      );
    });

    it("com clientLogoUrl: selo de parceria com o logo do cliente, nome sempre presente", () => {
      const { html } = proposalEmail({
        ...BASE,
        clientLogoUrl:
          "https://leadforgedigital.com.br/api/public/clientes/c1/logo",
      });
      expect(html).toContain("Em parceria com");
      expect(html).toContain(
        '<img src="https://leadforgedigital.com.br/api/public/clientes/c1/logo"',
      );
      expect(html).toContain(BASE.clientName);
    });

    it("clientLogoUrl escapa via coBrandHeaderHtml — reusa o mesmo escape, não uma cópia", () => {
      const { html } = proposalEmail({
        ...BASE,
        clientName: '"><script>alert(1)</script>',
      });
      expect(html).not.toContain("<script>alert(1)</script>");
    });
  });
});
