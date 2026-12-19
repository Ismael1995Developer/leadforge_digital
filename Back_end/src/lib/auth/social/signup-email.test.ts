import { describe, expect, it } from "vitest";

import {
  socialSignupCodeHtml,
  socialSignupCodeSubject,
  socialSignupCodeText,
} from "./signup-email";
import { legisproEmailTheme } from "@backend/lib/saas-billing/email-theme";

describe("Feature-076.5 — e-mail do código do cadastro social", () => {
  it("assunto com a marca do produto", () => {
    expect(socialSignupCodeSubject("erp_juridico")).toMatch(/LegisPro/);
  });

  it("texto leva só o código: sem link, sem token, e avisa que nada foi criado", () => {
    const text = socialSignupCodeText("123456", "LegisPro");
    expect(text).toContain("123456");
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).toMatch(/nenhuma conta foi criada/);
    expect(text).toMatch(/30 minutos/);
  });

  it("HTML com e sem tema, sem link de ação e com o código escapado", () => {
    for (const theme of [null, legisproEmailTheme("https://exemplo.test")]) {
      const html = socialSignupCodeHtml("<b>1</b>", "LegisPro", theme);
      expect(html).toContain("&lt;b&gt;1&lt;/b&gt;");
      expect(html).not.toContain("<b>1</b>");
      expect(html).not.toMatch(/href="https?:\/\/[^"]*(token|verificar)/);
    }
  });
});
