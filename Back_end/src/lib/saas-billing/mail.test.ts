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
