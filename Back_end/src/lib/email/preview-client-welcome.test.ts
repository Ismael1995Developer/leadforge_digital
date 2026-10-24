/**
 * Preview client.welcome — fixture fictícia, paridade com welcomeEmail.
 */
import { describe, expect, it } from "vitest";
import {
  buildClientWelcomePreview,
  previewClientWelcomeFixture,
} from "./preview-client-welcome";
import { welcomeEmail } from "@backend/lib/clientes/welcome-email";

describe("preview client.welcome", () => {
  it("fixture fictícia; paridade com welcomeEmail; sem token", () => {
    const fixture = previewClientWelcomeFixture();
    expect(fixture.clientCompanyName).toBe("Cliente Exemplo");
    expect(fixture.clientContactName).toBe("Contato Exemplo");

    const preview = buildClientWelcomePreview();
    const expected = welcomeEmail(fixture);
    expect(preview.eventKey).toBe("client.welcome");
    expect(preview.subject).toBe(expected.subject);
    expect(preview.html).toBe(expected.html);
    expect(preview.html).not.toMatch(/token|password|shareToken/i);
  });
});
