/**
 * Etapa 10 — billing.charge_issued: flag, CODE_RENDERER, SPACE_OVERRIDE, variáveis.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Evita colisão Vitest ↔ next-auth (next/server) ao carregar cadeia de tickets.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(),
}));

import { chargeEmail, formatChargeAmount } from "@backend/lib/cobranca/emails";
import {
  buildBillingChargeIssuedPreview,
  buildBillingChargeIssuedVariableValues,
  previewBillingChargeIssuedFixture,
} from "@backend/lib/email/preview-billing-charge-issued";
import { setEmailTemplateOverridesEnabledForTests } from "@backend/lib/email/template-overrides-flag";
import {
  interpolateBodyTemplate,
  listTemplateVariableDefs,
} from "@backend/lib/email/templates/variables";
import * as renderDispatch from "@backend/lib/email/templates/render-dispatch";
import { renderBillingChargeIssuedStringTemplate } from "@backend/lib/email/templates/render-override";
import * as spaceOverride from "@backend/lib/email/templates/space-template-override";
import * as spaceEventConfig from "@backend/lib/email/space-event-config";
import { buildEventEmailPreview } from "@backend/lib/email/templates/render-preview";
import {
  resolveEmailTemplate,
  renderEmailTemplate,
} from "@backend/lib/email/templates/resolve";
import { sendEmail } from "@backend/lib/email/sender";
import { EMAIL_EVENTS } from "@backend/lib/email/events";

const TENANT = "leadforge";
const SPACE = "marketing";
const CHARGE = previewBillingChargeIssuedFixture();

beforeEach(() => {
  vi.spyOn(spaceOverride, "findActiveTemplateOverride").mockResolvedValue(null);
  vi.spyOn(spaceOverride, "lookupSpaceEmailTemplateOverride").mockResolvedValue(
    {
      status: "NOT_FOUND",
    },
  );
  vi.spyOn(spaceEventConfig, "getSpaceEmailEventConfig").mockResolvedValue({
    eventKey: "billing.charge_issued",
    space: SPACE,
    ccEmails: ["financeiro.cc@preview.invalid"],
    configured: true,
    updatedAt: null,
  } as Awaited<ReturnType<typeof spaceEventConfig.getSpaceEmailEventConfig>>);
});

afterEach(() => {
  setEmailTemplateOverridesEnabledForTests(undefined);
  vi.restoreAllMocks();
  vi.mocked(sendEmail).mockClear();
});

describe("billing.charge_issued — registry / allowlist", () => {
  it("FINANCE + SAFE_CC + previewSupported", () => {
    const m = EMAIL_EVENTS["billing.charge_issued"];
    expect(m.defaultSenderProfile).toBe("FINANCE");
    expect(m.ccClass).toBe("SAFE_CC");
    expect(m.previewSupported).toBe(true);
    expect(
      spaceOverride.isTemplateOverrideSupported("billing.charge_issued"),
    ).toBe(true);
  });

  it("allowlist tipada: MONEY / DATE / URL; sem token/env", () => {
    const defs = listTemplateVariableDefs("billing.charge_issued");
    expect(defs.find((d) => d.key === "billing.amount")?.type).toBe("MONEY");
    expect(defs.find((d) => d.key === "billing.dueDate")?.type).toBe("DATE");
    expect(defs.find((d) => d.key === "billing.link")?.type).toBe("URL");
    expect(defs.find((d) => d.key === "billing.description")?.type).toBe(
      "TEXT",
    );
    expect(defs.some((d) => d.key.includes("token"))).toBe(false);
    expect(defs.some((d) => d.key.includes("process.env"))).toBe(false);
  });

  it("amount MONEY e dueDate DATE interpolam formatados; XSS escapado", () => {
    const values = buildBillingChargeIssuedVariableValues({
      ...CHARGE,
      clientName: '<img src=x onerror="alert(1)">',
      description: "A < B",
    });
    expect(values["billing.amount"]).toBe(formatChargeAmount(1234.56));
    expect(values["billing.dueDate"]).toBe("15/10/2026");
    const body = interpolateBodyTemplate(
      "<p>{{client.companyName}} — {{billing.description}} {{billing.amount}}</p>",
      "billing.charge_issued",
      values,
    );
    expect(body).toContain("&lt;img");
    expect(body).toContain("A &lt; B");
    expect(body).toContain(formatChargeAmount(1234.56));
  });

  it("billing.link URL em href; URL inválida bloqueada; TEXT não vira href", () => {
    const values = buildBillingChargeIssuedVariableValues(CHARGE);
    const ok = interpolateBodyTemplate(
      '<a href="{{billing.link}}">pagar</a>',
      "billing.charge_issued",
      values,
    );
    expect(ok).toContain(`href="${CHARGE.link}"`);

    expect(() =>
      interpolateBodyTemplate(
        '<a href="{{billing.link}}">x</a>',
        "billing.charge_issued",
        {
          ...values,
          "billing.link": "javascript:alert(1)",
        },
      ),
    ).toThrow(/URL/i);

    expect(() =>
      interpolateBodyTemplate(
        '<a href="{{billing.description}}">x</a>',
        "billing.charge_issued",
        values,
      ),
    ).toThrow(/somente URL/i);
  });
});

describe("billing.charge_issued — dispatch / flag", () => {
  it("flag false → CODE_RENDERER idêntico a chargeEmail; sem lookup", async () => {
    setEmailTemplateOverridesEnabledForTests(false);
    const expected = chargeEmail(CHARGE);
    const out = await renderDispatch.renderBillingChargeIssuedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      charge: CHARGE,
    });
    expect(out).toMatchObject({
      source: "SYSTEM",
      mode: "CODE_RENDERER",
      subject: expected.subject,
      html: expected.html,
    });
    expect(
      spaceOverride.lookupSpaceEmailTemplateOverride,
    ).not.toHaveBeenCalled();
  });

  it("flag true sem override → CODE_RENDERER", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    vi.mocked(spaceOverride.lookupSpaceEmailTemplateOverride).mockResolvedValue(
      {
        status: "NOT_FOUND",
      },
    );
    const expected = chargeEmail(CHARGE);
    const out = await renderDispatch.renderBillingChargeIssuedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      charge: CHARGE,
    });
    expect(out.source).toBe("SYSTEM");
    expect(out.subject).toBe(expected.subject);
    expect(out.html).toBe(expected.html);
  });

  it("override válido → SPACE_OVERRIDE; inválido → fallback CODE_RENDERER", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    vi.mocked(spaceOverride.lookupSpaceEmailTemplateOverride).mockResolvedValue(
      {
        status: "ACTIVE",
        subjectTemplate: "Pgto {{billing.description}} — {{billing.amount}}",
        bodyTemplate:
          '<p>Olá {{client.companyName}}</p><p><a href="{{billing.link}}">Pagar</a></p>',
      },
    );
    const ok = await renderDispatch.renderBillingChargeIssuedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      charge: CHARGE,
    });
    expect(ok.source).toBe("SPACE_OVERRIDE");
    expect(ok.mode).toBe("STRING_TEMPLATE");
    expect(ok.subject).toContain("Cobrança #123");
    expect(ok.html).toContain(CHARGE.link);
    expect(ok.html).toContain("Cliente Exemplo");

    vi.mocked(spaceOverride.lookupSpaceEmailTemplateOverride).mockResolvedValue(
      {
        status: "ACTIVE",
        subjectTemplate: "Bad {{evil.token}}",
        bodyTemplate: "<p>x</p>",
      },
    );
    const fb = await renderDispatch.renderBillingChargeIssuedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      charge: CHARGE,
    });
    expect(fb.source).toBe("SYSTEM");
    expect(fb.fallbackReason).toBeTruthy();
    expect(fb.html).toBe(chargeEmail(CHARGE).html);
  });
});

describe("billing.charge_issued — preview", () => {
  it("SYSTEM preview = CODE_RENDERER; sem SMTP/PII/token real", async () => {
    const expected = buildBillingChargeIssuedPreview();
    const preview = await buildEventEmailPreview({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(preview.templateSource).toBe("SYSTEM");
    expect(preview.senderProfile).toBe("FINANCE");
    expect(preview.senderProfileLabel).toBe("Financeiro");
    expect(preview.subject).toBe(expected.subject);
    expect(preview.html).toBe(expected.html);
    expect(preview.html).toContain("Cliente Exemplo");
    expect(preview.html).toContain("preview-ficticio");
    expect(preview.html).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
    expect(preview.ccEmails).toEqual(["financeiro.cc@preview.invalid"]);
    expect(preview.replyToDescription).toMatch(/EMAIL_FROM/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("resolve/render SYSTEM para billing", async () => {
    const r = await resolveEmailTemplate({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(r).toMatchObject({
      source: "SYSTEM",
      mode: "CODE_RENDERER",
    });
    const rendered = await renderEmailTemplate({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(rendered.subject).toBe(chargeEmail(CHARGE).subject);
  });
});

describe("billing.charge_issued — string template wrap", () => {
  it("assunto com CR/LF rejeitado; fragmento envolvido pelo wrap institucional", () => {
    expect(() =>
      renderBillingChargeIssuedStringTemplate({
        space: SPACE,
        subjectTemplate: "a\r\nBcc: evil",
        bodyTemplate: "<p>ok</p>",
        charge: CHARGE,
      }),
    ).toThrow(/controle|Assunto/i);

    const out = renderBillingChargeIssuedStringTemplate({
      space: SPACE,
      subjectTemplate: "{{billing.description}}",
      bodyTemplate: "<p>{{billing.amount}}</p>",
      charge: CHARGE,
    });
    expect(out.subject).toBe("Cobrança #123");
    expect(out.body).toContain("Cobrança disponível para pagamento");
    expect(out.body).toContain(formatChargeAmount(1234.56));
  });
});
