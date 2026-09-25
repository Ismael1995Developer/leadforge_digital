import { describe, expect, it } from "vitest";
import {
  chargeEmail,
  chargeEmailBodyFragment,
  wrapBillingChargeIssuedEmailFragment,
} from "./emails";

const BASE = {
  brandName: "LeadForge Digital",
  clientName: "Fulano de Tal",
  description: "Mensalidade — Setembro",
  amount: 500,
  dueDate: "10/03/2026",
  link: "https://leadforgedigital.com.br/cobranca/tok123",
};

describe("chargeEmail", () => {
  it("assunto e corpo trazem valor e link", () => {
    const { subject, html } = chargeEmail(BASE);
    expect(subject).toContain("Cobrança");
    expect(html).toContain(BASE.link);
  });

  it("wrap + fragmento = chargeEmail byte-a-byte (CODE_RENDERER)", () => {
    const full = chargeEmail(BASE);
    const fragment = chargeEmailBodyFragment(BASE);
    const wrapped = wrapBillingChargeIssuedEmailFragment(BASE, fragment);
    expect(wrapped).toBe(full.html);
  });

  describe("co-branding (identidade visual por cliente)", () => {
    it("sem spaceLogoUrl/clientLogoUrl: fallback idêntico ao comportamento anterior (só texto)", () => {
      const { html } = chargeEmail(BASE);
      expect(html).not.toContain("<img");
      expect(html).toContain(BASE.brandName);
    });

    it("com spaceLogoUrl e clientLogoUrl: logo do Space em destaque + selo de parceria do cliente", () => {
      const { html } = chargeEmail({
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

    it("sem clientName (fatura sem Client): nenhum selo de parceria", () => {
      const { html } = chargeEmail({ ...BASE, clientName: null });
      expect(html).not.toContain("parceria");
    });
  });
});
