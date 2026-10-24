/**
 * Etapa 11B — client.welcome: registry, CODE_RENDERER, preview, variáveis.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { EMAIL_EVENTS } from "@backend/lib/email/events";
import { isTemplateOverrideSupported } from "@backend/lib/email/templates/space-template-override";
import {
  listTemplateVariableDefs,
  isAllowedTemplateVariable,
} from "@backend/lib/email/templates/variables";
import {
  buildClientWelcomePreview,
  previewClientWelcomeFixture,
} from "@backend/lib/email/preview-client-welcome";
import { welcomeEmail } from "@backend/lib/clientes/welcome-email";
import { resolveEmailTemplate } from "@backend/lib/email/templates/resolve";

describe("client.welcome — registry / allowlist", () => {
  it("CONTACT + SAFE_CC + preview + grupo Cliente/Onboarding", () => {
    const m = EMAIL_EVENTS["client.welcome"];
    expect(m.status).toBe("AVAILABLE");
    expect(m.defaultSenderProfile).toBe("CONTACT");
    expect(m.ccClass).toBe("SAFE_CC");
    expect(m.group).toBe("Cliente / Onboarding");
    expect(m.previewSupported).toBe(true);
    expect(m.replyToDescription).toMatch(/CONTACT/i);
    expect(isTemplateOverrideSupported("client.welcome")).toBe(true);
  });

  it("allowlist mínima sem password/token/env", () => {
    const defs = listTemplateVariableDefs("client.welcome");
    const keys = defs.map((d) => d.key);
    expect(keys).toEqual([
      "client.companyName",
      "client.contactName",
      "brand.name",
    ]);
    expect(isAllowedTemplateVariable("client.welcome", "password")).toBe(false);
    expect(isAllowedTemplateVariable("client.welcome", "panelUrl")).toBe(false);
  });
});

describe("client.welcome — CODE_RENDERER / preview", () => {
  it("fixture sem PII real nem token", () => {
    const f = previewClientWelcomeFixture();
    expect(f.clientCompanyName).toBe("Cliente Exemplo");
    expect(f.clientContactName).toBe("Contato Exemplo");
    const { subject, html } = welcomeEmail(f);
    expect(subject).toContain("LeadForge");
    expect(html).toContain("Cliente Exemplo");
    expect(html).not.toMatch(/password|token|cobrança/i);
  });

  it("preview builder + resolve SYSTEM", async () => {
    const preview = buildClientWelcomePreview();
    expect(preview.eventKey).toBe("client.welcome");
    expect(preview.subject.length).toBeGreaterThan(0);
    expect(preview.html).toContain("Bem-vindo");

    const resolved = await resolveEmailTemplate({
      eventKey: "client.welcome",
      tenantId: "leadforge",
      space: "marketing",
    });
    expect(resolved.source).toBe("SYSTEM");
    expect(resolved.mode).toBe("CODE_RENDERER");
  });

  it("preview zero SMTP (só CODE_RENDERER local)", () => {
    const preview = buildClientWelcomePreview();
    expect(preview.html.length).toBeGreaterThan(0);
    const again = welcomeEmail(previewClientWelcomeFixture());
    expect(again.subject).toBe(preview.subject);
  });
});
