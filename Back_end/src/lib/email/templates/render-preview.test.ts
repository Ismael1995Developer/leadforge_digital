import { describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/tickets/opening-email", () => ({
  brandedConfig: vi.fn(async (_space: string, form: unknown) => form),
}));
vi.mock("@backend/lib/email/space-event-config", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/email/space-event-config")
    >();
  return {
    ...actual,
    getSpaceEmailEventConfig: vi.fn().mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      ccEmails: ["gestor@preview.invalid"],
      configured: false,
    }),
  };
});
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(),
}));
vi.mock(
  "@backend/lib/email/templates/space-template-override",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@backend/lib/email/templates/space-template-override")
      >();
    return {
      ...actual,
      findActiveTemplateOverride: vi.fn().mockResolvedValue(null),
    };
  },
);

import { sendEmail } from "@backend/lib/email/sender";
import { buildEventEmailPreview } from "./render-preview";
import { renderEmailTemplate, resolveEmailTemplate } from "./resolve";
import { teamSubject, renderTeamEmail } from "@backend/lib/tickets/email";
import { previewTicketOpenedFixture } from "@backend/lib/email/preview-ticket-opened";
import { getTicketForm } from "@backend/lib/tickets/form-config";

describe("resolveEmailTemplate", () => {
  it("ticket.opened → SYSTEM / CODE_RENDERER / sem strings editáveis", async () => {
    const r = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: "leadforge",
      space: "myfamily",
    });
    expect(r).toMatchObject({
      eventKey: "ticket.opened",
      source: "SYSTEM",
      mode: "CODE_RENDERER",
      subjectTemplate: null,
      bodyTemplate: null,
      sourceLabel: "Padrão do sistema",
    });
    expect(r.allowedVariables.length).toBeGreaterThan(0);
  });

  it("eventKey inválido falha; proposal ainda sem piloto de template", async () => {
    await expect(
      resolveEmailTemplate({
        eventKey: "nao.existe",
        tenantId: "leadforge",
        space: "myfamily",
      }),
    ).rejects.toThrow(/desconhecido/i);
    await expect(
      resolveEmailTemplate({
        eventKey: "proposal.sent",
        tenantId: "leadforge",
        space: "myfamily",
      }),
    ).rejects.toThrow(/ainda não disponível/i);
  });
});

describe("resolveEmailTemplate — billing.charge_issued", () => {
  it("billing → SYSTEM / CODE_RENDERER", async () => {
    const r = await resolveEmailTemplate({
      eventKey: "billing.charge_issued",
      tenantId: "leadforge",
      space: "marketing",
    });
    expect(r).toMatchObject({
      eventKey: "billing.charge_issued",
      source: "SYSTEM",
      mode: "CODE_RENDERER",
      subjectTemplate: null,
      bodyTemplate: null,
    });
    expect(r.allowedVariables).toContain("billing.link");
  });
});

describe("renderEmailTemplate — contrato source/subject/body", () => {
  it("SYSTEM: subject/body idênticos ao renderer de produção", async () => {
    const space = "myfamily";
    const form = getTicketForm(space)!;
    const ticket = previewTicketOpenedFixture(space);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";

    const out = await renderEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: "leadforge",
      space,
    });

    expect(out).toMatchObject({
      source: "SYSTEM",
      sourceLabel: "Padrão do sistema",
      subject: teamSubject(ticket, form),
      body: renderTeamEmail(ticket, form, panelUrl),
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("buildEventEmailPreview — piloto ticket.opened", () => {
  it("fallback SYSTEM preserva subject/html do renderer atual", async () => {
    const space = "myfamily";
    const form = getTicketForm(space)!;
    const ticket = previewTicketOpenedFixture(space);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";
    const expectedSubject = teamSubject(ticket, form);
    const expectedHtml = renderTeamEmail(ticket, form, panelUrl);

    const preview = await buildEventEmailPreview({
      eventKey: "ticket.opened",
      tenantId: "leadforge",
      space,
    });

    expect(preview.templateSource).toBe("SYSTEM");
    expect(preview.templateSourceLabel).toBe("Padrão do sistema");
    expect(preview.senderProfile).toBe("SUPPORT");
    expect(preview.senderProfileLabel).toBe("Suporte");
    expect(preview.subject).toBe(expectedSubject);
    expect(preview.html).toBe(expectedHtml);
    expect(preview.html).not.toContain("<script>");
    expect(preview.ccEmails).toEqual(["gestor@preview.invalid"]);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
