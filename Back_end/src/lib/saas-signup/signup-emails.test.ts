import { describe, expect, it } from "vitest";

import {
  existingAccountHtml,
  existingAccountLinks,
  existingAccountSubject,
  existingAccountText,
} from "./existing-account-email";
import { signupBrand } from "./products";
import {
  verificationEmailHtml,
  verificationEmailSubject,
  verificationEmailText,
} from "./verification-email";

const BASE = "https://leadforgedigital.com.br";

describe("e-mail de confirmação (033.C6)", () => {
  it("usa a marca do produto no assunto", () => {
    expect(verificationEmailSubject("erp_juridico")).toBe(
      "Confirme seu e-mail — LegisPro",
    );
    expect(verificationEmailSubject("leadforge_flow")).toBe(
      "Confirme seu e-mail — LeadForge OS",
    );
    expect(verificationEmailSubject(undefined)).toBe(
      "Confirme seu e-mail — LeadForge OS",
    );
    expect(signupBrand("erp_juridico")).toBe("LegisPro");
  });

  it("tem texto puro com o código e o link visível", () => {
    const link = `${BASE}/verificar-email?token=abc`;
    const text = verificationEmailText(link, "123456", "LegisPro");
    expect(text).toContain("LegisPro");
    expect(text).toContain("123456");
    expect(text).toContain(link);
    expect(text).not.toContain("<");
    const html = verificationEmailHtml(link, "123456", "LegisPro");
    expect(html.split(link).length).toBeGreaterThan(2); // href + URL por extenso
  });

  it("sem código, só o link", () => {
    const text = verificationEmailText(`${BASE}/x`, null);
    expect(text).not.toContain("código de confirmação");
  });
});

describe("e-mail 'Você já tem conta' (033.C2)", () => {
  it("LegisPro oferece adicionar o produto à organização existente", () => {
    const links = existingAccountLinks(BASE, "erp_juridico");
    expect(links.addProduct).toBe(`${BASE}/conta/plano?produto=erp_juridico`);
    expect(links.login).toContain("/login?next=");
    expect(existingAccountSubject("erp_juridico")).toContain("LegisPro");
    expect(existingAccountText(links, "erp_juridico")).toContain(
      links.addProduct!,
    );
    expect(existingAccountHtml(links, "erp_juridico")).toContain(links.login);
  });

  it("Flow só leva ao login", () => {
    const links = existingAccountLinks(BASE, "leadforge_flow");
    expect(links.addProduct).toBeNull();
    expect(links.login).toBe(`${BASE}/login`);
    expect(existingAccountText(links, "leadforge_flow")).not.toContain(
      "/conta/plano",
    );
  });
});

describe("confirmação com a marca do LegisPro (Feature-037)", () => {
  it("logo, código em destaque, botão e link por extenso; sem oferta", async () => {
    const { legisproEmailTheme } = await import(
      "@backend/lib/saas-billing/email-theme"
    );
    const link = `${BASE}/verificar-email?token=abc`;
    const html = verificationEmailHtml(
      link,
      "123456",
      "LegisPro",
      legisproEmailTheme(BASE),
    );
    expect(html).toContain(`${BASE}/brand/legispro/logo.png`);
    expect(html).toContain("Confirme seu e-mail");
    expect(html).toContain("123456");
    expect(html).toContain(`href="${link}"`);
    expect(html).not.toContain("Conheça o plano");
  });

  it("sem tema, o HTML de antes", () => {
    const link = `${BASE}/verificar-email?token=abc`;
    expect(verificationEmailHtml(link, null, "LeadForge OS")).toBe(
      verificationEmailHtml(link, null, "LeadForge OS", null),
    );
    expect(verificationEmailHtml(link, null)).not.toContain("<!DOCTYPE");
  });
});
