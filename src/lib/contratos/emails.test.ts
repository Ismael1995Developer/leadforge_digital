import { describe, expect, it } from "vitest";
import { contractEmail } from "./emails";

const BASE = {
  brandName: "LeadForge Digital",
  clientName: "Fulano de Tal",
  title: "Site institucional",
  deadline: null as string | null,
  link: "https://leadforgedigital.com.br/contrato/abc123",
};

describe("contractEmail", () => {
  it("1º envio: assunto sem 'reenvio', link presente", () => {
    const { subject, html } = contractEmail(BASE);
    expect(subject).toBe(
      "Contrato Site institucional — pronto para assinatura",
    );
    expect(html).toContain(BASE.link);
  });

  it("reenvio: assunto muda de tom", () => {
    const { subject } = contractEmail({ ...BASE, resend: true });
    expect(subject).toBe(
      "Reenvio: contrato Site institucional — assinatura pendente",
    );
  });

  describe("co-branding (identidade visual por cliente)", () => {
    it("sem spaceLogoUrl/clientLogoUrl: fallback idêntico ao comportamento anterior (só texto)", () => {
      const { html } = contractEmail(BASE);
      expect(html).not.toContain("<img");
      expect(html).toContain(BASE.brandName);
    });

    it("com spaceLogoUrl e clientLogoUrl: logo do Space em destaque + selo de parceria do cliente", () => {
      const { html } = contractEmail({
        ...BASE,
        spaceLogoUrl: "https://x.test/api/marca/marketing/logo",
        clientLogoUrl: "https://x.test/api/public/clientes/c1/logo",
      });
      expect(html).toContain(
        '<img src="https://x.test/api/marca/marketing/logo"',
      );
      expect(html).toContain("Em parceria com");
      expect(html).toContain(
        '<img src="https://x.test/api/public/clientes/c1/logo"',
      );
    });

    it("sem clientName: nenhum selo de parceria (contrato sem cliente vinculado, teoricamente impossível, mas não pode quebrar)", () => {
      const { html } = contractEmail({ ...BASE, clientName: null });
      expect(html).not.toContain("parceria");
    });
  });
});
