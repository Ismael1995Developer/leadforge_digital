import { describe, expect, it } from "vitest";
import {
  buildBillingChargeIssuedPreview,
  previewBillingChargeIssuedFixture,
} from "./preview-billing-charge-issued";
import { chargeEmail } from "@backend/lib/cobranca/emails";

describe("preview billing.charge_issued", () => {
  it("fixture fictícia; paridade com chargeEmail; sem UUID de token", () => {
    const fixture = previewBillingChargeIssuedFixture();
    expect(fixture.clientName).toBe("Cliente Exemplo");
    expect(fixture.description).toBe("Cobrança #123");
    expect(fixture.link).toContain("preview-ficticio");

    const preview = buildBillingChargeIssuedPreview();
    const expected = chargeEmail(fixture);
    expect(preview.eventKey).toBe("billing.charge_issued");
    expect(preview.subject).toBe(expected.subject);
    expect(preview.html).toBe(expected.html);
    expect(preview.html).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });
});
