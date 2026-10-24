/**
 * Override de template por Space — integração (TEST_DATABASE_URL).
 * Envio real NÃO consome override nesta etapa.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});

vi.mock("@backend/lib/tickets/opening-email", () => ({
  brandedConfig: vi.fn(async (_space: string, form: unknown) => form),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import {
  clearSpaceEmailTemplateOverride,
  getSpaceEmailTemplateOverride,
  saveSpaceEmailTemplateOverride,
} from "./space-template-override";
import { renderEmailTemplate, resolveEmailTemplate } from "./resolve";
import { buildEventEmailPreview } from "./render-preview";
import { teamSubject, renderTeamEmail } from "@backend/lib/tickets/email";
import { previewTicketOpenedFixture } from "@backend/lib/email/preview-ticket-opened";
import { getTicketForm } from "@backend/lib/tickets/form-config";

const TENANT = "leadforge";
const SPACE = "myfamily";
const OTHER = "marketing";

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  await prisma.spaceEmailTemplateOverride.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
});

afterEach(async () => {
  await prisma.spaceEmailTemplateOverride.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
});

describe("SpaceEmailTemplateOverride", () => {
  it("default resolve → SYSTEM / CODE_RENDERER", async () => {
    const r = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(r).toMatchObject({
      source: "SYSTEM",
      mode: "CODE_RENDERER",
      sourceLabel: "Padrão do sistema",
    });
  });

  it("salva override sanitizado e resolve SPACE_OVERRIDE", async () => {
    const saved = await saveSpaceEmailTemplateOverride(
      TENANT,
      SPACE,
      "ticket.opened",
      {
        subjectTemplate: "OS {{ticket.protocol}} — {{brand.name}}",
        bodyTemplate: `
          <p>Olá {{ticket.requesterName}}</p>
          <script>alert(1)</script>
          <a href="{{panelUrl}}">painel</a>
        `,
      },
      "admin-test",
    );
    expect(saved.source).toBe("SPACE_OVERRIDE");
    expect(saved.bodyTemplate).not.toMatch(/script/i);
    expect(saved.sanitizationStripped).toBe(true);

    const r = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(r.source).toBe("SPACE_OVERRIDE");
    expect(r.mode).toBe("STRING_TEMPLATE");

    const rendered = await renderEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(rendered.source).toBe("SPACE_OVERRIDE");
    expect(rendered.subject).toMatch(/OS-PREVIEW-1234/);
    expect(rendered.body).toContain("Cliente Exemplo");
    expect(rendered.body).not.toContain("<script>");
    // Branding base preservado (layout institucional, não só o fragmento)
    expect(rendered.body).toContain("Novo chamado para triar");
    expect(rendered.body).toContain("LeadForge OS");
    expect(rendered.body).toMatch(/linear-gradient/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("isolamento cross-space: override não vaza", async () => {
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Privado {{ticket.number}}",
      bodyTemplate: "<p>{{ticket.subject}}</p>",
    });
    const other = await getSpaceEmailTemplateOverride(
      TENANT,
      OTHER,
      "ticket.opened",
    );
    expect(other.configured).toBe(false);
    expect(other.source).toBe("SYSTEM");

    const otherResolve = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: OTHER,
    });
    expect(otherResolve.source).toBe("SYSTEM");
  });

  it("restore limpa e volta CODE_RENDERER", async () => {
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "X {{ticket.number}}",
      bodyTemplate: "<p>{{ticket.subject}}</p>",
    });
    await clearSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened");
    const r = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(r.source).toBe("SYSTEM");
  });

  it("rejeita variável inválida e HTML no subject", async () => {
    await expect(
      saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
        subjectTemplate: "Hi {{evil.token}}",
        bodyTemplate: "<p>ok</p>",
      }),
    ).rejects.toThrow(/não permitida/i);

    await expect(
      saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
        subjectTemplate: "Hi <b>x</b>",
        bodyTemplate: "<p>{{ticket.subject}}</p>",
      }),
    ).rejects.toThrow(/HTML/i);
  });

  it("rejeita TEXT em href", async () => {
    await expect(
      saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
        subjectTemplate: "OS {{ticket.number}}",
        bodyTemplate: '<a href="{{ticket.subject}}">x</a>',
      }),
    ).rejects.toThrow(/somente URL/i);
  });

  it("rejeita documento HTML completo no body", async () => {
    await expect(
      saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
        subjectTemplate: "OS {{ticket.number}}",
        bodyTemplate: "<!DOCTYPE html><html><body><p>x</p></body></html>",
      }),
    ).rejects.toThrow(/fragmento/i);
  });

  it("ticket.opened sem override: preview idêntico ao renderer de produção", async () => {
    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";
    const preview = await buildEventEmailPreview({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(preview.templateSource).toBe("SYSTEM");
    expect(preview.subject).toBe(teamSubject(ticket, form));
    expect(preview.html).toBe(renderTeamEmail(ticket, form, panelUrl));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("override inativo (active=false) cai no CODE_RENDERER", async () => {
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Custom {{ticket.number}}",
      bodyTemplate: "<p>{{ticket.subject}}</p>",
    });
    await prisma.spaceEmailTemplateOverride.updateMany({
      where: { tenantId: TENANT, space: SPACE, eventKey: "ticket.opened" },
      data: { active: false },
    });
    const r = await resolveEmailTemplate({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: SPACE,
    });
    expect(r.source).toBe("SYSTEM");
  });
});
