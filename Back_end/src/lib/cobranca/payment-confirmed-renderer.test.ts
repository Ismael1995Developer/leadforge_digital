import { describe, expect, it } from "vitest";
import { paymentConfirmedEmail } from "./payment-confirmed-renderer";

describe("paymentConfirmedEmail", () => {
  it("renderiza recibo sem link de pagamento", () => {
    const r = paymentConfirmedEmail({
      brandName: "LeadForge",
      clientName: "Acme Ltda",
      description: "Mensalidade março",
      amount: 1500,
      dueDate: "10/03/2026",
      paymentDate: "08/03/2026",
    });
    expect(r.subject).toMatch(/confirmado|pagamento|recibo/i);
    expect(r.html).toContain("Mensalidade março");
    expect(r.html).toContain("Acme Ltda");
    expect(r.html).not.toMatch(/\/cobranca\//);
  });
});
