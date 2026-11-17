import { describe, expect, it } from "vitest";
import { billingEmailHtml, billingEmailText } from "./mail";

const base = {
  kind: "payment_confirmed" as const,
  packageLabel: "Basic",
  amountCents: 5990,
  dueAt: new Date("2026-12-16T12:00:00.000Z"),
  method: "pix" as const,
  link: "https://leadforgedigital.com.br/conta/plano?produto=erp_juridico",
};

describe("pagamento confirmado lembra o acesso (Feature-036)", () => {
  it("LegisPro: diz como entrar, sem reenviar nem citar senha", () => {
    const ctx = { ...base, productKey: "erp_juridico" };
    const text = billingEmailText(ctx);
    expect(text).toMatch(/Para entrar no LegisPro/);
    expect(text).toMatch(/Abrir LegisPro/);
    expect(text).not.toMatch(/senha/i);
    expect(billingEmailHtml(ctx)).not.toMatch(/senha/i);
  });

  it("Flow continua com o texto de antes", () => {
    const text = billingEmailText({ ...base, productKey: "leadforge_flow" });
    expect(text).toMatch(/Seu acesso está em dia\./);
    expect(text).not.toMatch(/LegisPro/);
  });
});

describe("e-mails do LegisPro com marca e oferta (Feature-037)", () => {
  const legis = {
    ...base,
    productKey: "erp_juridico",
    cycle: "monthly" as const,
    base: "https://leadforgedigital.com.br",
    upgrade: {
      kind: "package" as const,
      targetLabel: "Plus",
      targetCode: "plus" as const,
      cycle: "monthly" as const,
      priceCents: 11990,
      savingsCents: null,
      highlights: ["Usuários: até 5", "Módulo <Financeiro>"],
      path: "/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly",
    },
  };
  const OFFER_URL =
    "https://leadforgedigital.com.br/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly";

  it("pagamento confirmado: logo, resumo, botão e oferta do plano acima", () => {
    const html = billingEmailHtml(legis);
    expect(html).toContain(
      'src="https://leadforgedigital.com.br/brand/legispro/logo.png"',
    );
    expect(html).toContain('alt="LegisPro"');
    expect(html).toContain("Pagamento confirmado");
    expect(html).toContain("Basic · mensal");
    expect(html).toMatch(/R\$\s59,90/);
    expect(html).toContain("Conheça o plano Plus");
    expect(html).toContain(OFFER_URL);
    expect(html).toContain("a partir da próxima renovação");
    // Texto do Master/oferta sempre escapado.
    expect(html).toContain("Módulo &lt;Financeiro&gt;");
    expect(html).not.toMatch(/senha/i);
    // Rodapé corrigido: pagamento confirmado não manda "desconsiderar".
    expect(html).not.toMatch(/já pagou/);
    const text = billingEmailText(legis);
    expect(text).toContain(`Conheça o plano Plus: R$`);
    expect(text).toContain(OFFER_URL);
    expect(text).not.toMatch(/já pagou/);
  });

  it("sem oferta na falha de pagamento e no vence hoje", () => {
    for (const kind of ["payment_failed", "due_today"] as const) {
      const ctx = { ...legis, kind };
      expect(billingEmailHtml(ctx)).not.toContain("Conheça o plano");
      expect(billingEmailText(ctx)).not.toContain(OFFER_URL);
    }
    expect(billingEmailHtml({ ...legis, kind: "renewal_reminder" })).toContain(
      "Conheça o plano Plus",
    );
  });

  it("Premium mensal → anual mostra a economia", () => {
    const html = billingEmailHtml({
      ...legis,
      upgrade: {
        ...legis.upgrade,
        kind: "yearly",
        targetLabel: "Premium",
        targetCode: "premium",
        cycle: "yearly",
        priceCents: 199900,
        savingsCents: 39980,
        highlights: [],
        path: "/conta/plano?produto=erp_juridico&plano=premium&ciclo=yearly",
      },
    });
    expect(html).toMatch(/economize R\$\s399,80/);
    expect(html).toContain("Mudar para o anual");
  });

  it("Flow segue no layout simples, sem oferta", () => {
    const html = billingEmailHtml({ ...legis, productKey: "leadforge_flow" });
    expect(html).not.toContain("<!DOCTYPE html>");
    expect(html).not.toContain("Conheça o plano");
    expect(html).toContain("Abrir minha assinatura");
  });
});
