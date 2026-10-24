/**
 * Etapa 9B — feature flag + dispatch de ticket.opened com override.
 * SMTP mockado; Postgres real para override (TEST_DATABASE_URL).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return {
    ...actual,
    logWarn: vi.fn().mockResolvedValue(undefined),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { logWarn } from "@backend/lib/observability/logger";
import {
  isEmailTemplateOverridesEnabled,
  setEmailTemplateOverridesEnabledForTests,
} from "@backend/lib/email/template-overrides-flag";
import { renderTicketOpenedForDispatch } from "@backend/lib/email/templates/render-dispatch";
import {
  clearSpaceEmailTemplateOverride,
  findActiveTemplateOverride,
  saveSpaceEmailTemplateOverride,
} from "@backend/lib/email/templates/space-template-override";
import { teamSubject, renderTeamEmail } from "@backend/lib/tickets/email";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { previewTicketOpenedFixture } from "@backend/lib/email/preview-ticket-opened";
import { deliverOpeningEmail } from "@backend/lib/tickets/opening-email";
import { createTicket } from "@backend/lib/tickets/repository";
import { saveTicketNotificationConfig } from "@backend/lib/tickets/notification-config";
import type { PublicTicketInput } from "@backend/lib/tickets/validation";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("myfamily");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("myfamily"),
);

const TENANT = "leadforge";
const SPACE = "myfamily";
const OTHER = "marketing";
const EQUIPE = "atendimento@equipe.9b.test";

const ticketIds: string[] = [];

async function novaOS() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: "Assunto real 9B",
    requesterName: "Joana",
    requesterEmail: "joana.9b@preview.invalid",
    priority: "HIGH",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  return ticket;
}

beforeEach(async () => {
  setEmailTemplateOverridesEnabledForTests(undefined);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  vi.mocked(logWarn).mockClear();
  await prisma.spaceEmailTemplateOverride.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
  await saveTicketNotificationConfig(TENANT, SPACE, {
    newTicketEmail: EQUIPE,
  });
});

afterEach(async () => {
  setEmailTemplateOverridesEnabledForTests(undefined);
  if (ticketIds.length) {
    await prisma.ticketEmailAttempt.deleteMany({
      where: { delivery: { ticketId: { in: ticketIds } } },
    });
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: ticketIds } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
    ticketIds.length = 0;
  }
  await prisma.spaceEmailTemplateOverride.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
});

describe("feature flag default", () => {
  it("default é false", () => {
    setEmailTemplateOverridesEnabledForTests(undefined);
    delete process.env.EMAIL_TEMPLATE_OVERRIDES_ENABLED;
    expect(isEmailTemplateOverridesEnabled()).toBe(false);
  });
});

describe("renderTicketOpenedForDispatch", () => {
  it("flag false → CODE_RENDERER idêntico a teamSubject/renderTeamEmail", async () => {
    setEmailTemplateOverridesEnabledForTests(false);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "CUSTOM {{ticket.number}}",
      bodyTemplate: "<p>custom {{ticket.subject}}</p>",
    });

    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";

    const out = await renderTicketOpenedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl,
    });

    expect(out.templateSource).toBe("SYSTEM");
    expect(out.mode).toBe("CODE_RENDERER");
    expect(out.subject).toBe(teamSubject(ticket, form));
    expect(out.html).toBe(renderTeamEmail(ticket, form, panelUrl));
    // Override existe mas flag false → não usa
    expect(out.subject).not.toMatch(/^CUSTOM /);
  });

  it("flag true sem override → CODE_RENDERER paridade (NOT_FOUND silencioso)", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=x";

    const out = await renderTicketOpenedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl,
    });

    expect(out).toMatchObject({
      source: "SYSTEM",
      templateSource: "SYSTEM",
      mode: "CODE_RENDERER",
      fallbackReason: "OVERRIDE_NOT_FOUND",
    });
    expect(out.subject).toBe(teamSubject(ticket, form));
    expect(out.html).toBe(renderTeamEmail(ticket, form, panelUrl));
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("flag true + override → SPACE_OVERRIDE com branding", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "OS custom {{ticket.protocol}}",
      bodyTemplate:
        '<p>Olá {{ticket.requesterName}}</p><p><a href="{{panelUrl}}">abrir</a></p>',
    });

    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";

    const out = await renderTicketOpenedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl,
    });

    expect(out.templateSource).toBe("SPACE_OVERRIDE");
    expect(out.source).toBe("SPACE_OVERRIDE");
    expect(out.mode).toBe("STRING_TEMPLATE");
    expect(out.fallbackReason).toBeUndefined();
    expect(out.subject).toContain("OS-PREVIEW-1234");
    expect(out.html).toContain("Cliente Exemplo");
    expect(out.html).toContain("Novo chamado para triar");
    expect(out.html).toContain("LeadForge OS");
    expect(out.html).toMatch(/linear-gradient/i);
    expect(out.html).not.toContain("<script>");
  });

  it("override inactive → CODE_RENDERER", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "X {{ticket.number}}",
      bodyTemplate: "<p>{{ticket.subject}}</p>",
    });
    await prisma.spaceEmailTemplateOverride.updateMany({
      where: { tenantId: TENANT, space: SPACE, eventKey: "ticket.opened" },
      data: { active: false },
    });

    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const out = await renderTicketOpenedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl: "https://leadforgedigital.com.br/x",
    });
    expect(out.templateSource).toBe("SYSTEM");
    expect(out.fallbackReason).toBe("OVERRIDE_INACTIVE");
    expect(out.subject).toBe(teamSubject(ticket, form));
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("override inválido (interpolação) → CODE_RENDERER + log", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    // Grava direto no banco bypassando validação de save (simula inconsistência)
    await prisma.spaceEmailTemplateOverride.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        eventKey: "ticket.opened",
        subjectTemplate: "Bad {{evil.token}}",
        bodyTemplate: "<p>ok</p>",
        active: true,
      },
    });

    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const out = await renderTicketOpenedForDispatch({
      tenantId: TENANT,
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl: "https://leadforgedigital.com.br/x",
    });

    expect(out.templateSource).toBe("SYSTEM");
    expect(out.fallbackReason).toBe("INTERPOLATION_ERROR");
    expect(out.html).toBe(
      renderTeamEmail(ticket, form, "https://leadforgedigital.com.br/x"),
    );
    expect(logWarn).toHaveBeenCalled();
    const call = vi
      .mocked(logWarn)
      .mock.calls.find((c) => c[0]?.action === "dispatch_override_fallback");
    expect(call?.[0]?.metadata).toMatchObject({
      eventKey: "ticket.opened",
      templateSource: "SYSTEM",
      templateMode: "CODE_RENDERER",
      fallbackReason: "INTERPOLATION_ERROR",
    });
    // Sem PII / sem conteúdo do template no log
    expect(JSON.stringify(call?.[0])).not.toMatch(
      /evil\.token|Cliente Exemplo|joana|Bad \{\{/i,
    );
  });

  it("isolamento cross-space", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Privado {{ticket.number}}",
      bodyTemplate: "<p>privado</p>",
    });
    const other = await findActiveTemplateOverride({
      tenantId: TENANT,
      space: OTHER,
      eventKey: "ticket.opened",
    });
    expect(other).toBeNull();
  });
});

describe("deliverOpeningEmail + override", () => {
  it("flag false: um sendEmail, TO/CC/Reply-To/From intactos, CODE_RENDERER", async () => {
    setEmailTemplateOverridesEnabledForTests(false);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Nao deve usar {{ticket.number}}",
      bodyTemplate: "<p>nao</p>",
    });
    await prisma.spaceEmailEventConfig.deleteMany({
      where: { tenantId: TENANT, space: SPACE, eventKey: "ticket.opened" },
    });
    await prisma.spaceEmailEventConfig.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        eventKey: "ticket.opened",
        ccEmails: ["gestor.9b@preview.invalid"],
      },
    });

    const ticket = await novaOS();
    const result = await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(result.outcome).toBe("SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0]![0]!;
    expect(arg.to).toEqual([EQUIPE]);
    expect(arg.cc).toEqual(["gestor.9b@preview.invalid"]);
    expect(arg.replyTo).toBe("joana.9b@preview.invalid");
    expect(arg.senderProfile).toBe("SUPPORT");
    expect(arg.subject).not.toMatch(/Nao deve usar/);
    expect(arg.html).toContain("Novo chamado para triar");
  });

  it("flag true + override: subject/body custom, envelope preservado, 1 send", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Override {{ticket.protocol}}",
      bodyTemplate: "<p>Conteudo {{ticket.requesterName}}</p>",
    });

    const ticket = await novaOS();
    const result = await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(result.outcome).toBe("SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0]![0]!;
    expect(arg.subject).toMatch(/^Override /);
    expect(arg.html).toContain("Joana");
    expect(arg.html).toContain("Novo chamado para triar");
    expect(arg.to).toEqual([EQUIPE]);
    expect(arg.replyTo).toBe("joana.9b@preview.invalid");
    expect(arg.senderProfile).toBe("SUPPORT");

    // Idempotência: segundo envio não reenvia
    vi.mocked(sendEmail).mockClear();
    const again = await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(again.outcome).toBe("ALREADY_SENT");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("SMTP falha uma vez — sem send duplicado; log traz templateSource/mode", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "X {{ticket.number}}",
      bodyTemplate: "<p>{{ticket.subject}}</p>",
    });
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "smtp down",
    });

    const ticket = await novaOS();
    const result = await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(result.outcome).toBe("FAILED");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const smtpLog = vi
      .mocked(logWarn)
      .mock.calls.find((c) => c[0]?.action === "falha-envio");
    expect(smtpLog?.[0]?.metadata).toMatchObject({
      templateSource: "SPACE_OVERRIDE",
      templateMode: "STRING_TEMPLATE",
    });
    expect(JSON.stringify(smtpLog?.[0])).not.toMatch(
      /<p>|ticket\.subject|Joana/i,
    );
  });

  it("restore override → volta CODE_RENDERER no envio", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Temp {{ticket.number}}",
      bodyTemplate: "<p>temp</p>",
    });
    await clearSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened");

    const ticket = await novaOS();
    await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    const arg = vi.mocked(sendEmail).mock.calls[0]![0]!;
    expect(arg.subject).not.toMatch(/^Temp /);
    expect(arg.html).toContain("Novo chamado para triar");
  });

  it("override removido entre tentativas: retry usa CODE_RENDERER", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Antes {{ticket.number}}",
      bodyTemplate: "<p>antes</p>",
    });
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "smtp down",
    });

    const ticket = await novaOS();
    const first = await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(first.outcome).toBe("FAILED");
    expect(vi.mocked(sendEmail).mock.calls[0]![0]!.subject).toMatch(/^Antes /);

    await clearSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened");
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    vi.mocked(sendEmail).mockClear();

    const second = await deliverOpeningEmail(ticket.id, {
      trigger: "RESEND",
      requestedById: "admin-9c",
    });
    expect(second.outcome).toBe("SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0]![0]!;
    expect(arg.subject).not.toMatch(/^Antes /);
    expect(arg.html).toContain("Novo chamado para triar");
  });

  it("concorrência com override: no máximo um sendEmail", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Conc {{ticket.number}}",
      bodyTemplate: "<p>conc</p>",
    });
    const ticket = await novaOS();
    const resultados = await Promise.all([
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
    ]);
    const sent = resultados.filter((r) => r.outcome === "SENT");
    const already = resultados.filter(
      (r) => r.outcome === "ALREADY_SENT" || r.outcome === "IN_PROGRESS",
    );
    expect(sent.length).toBe(1);
    expect(already.length).toBe(2);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

describe("cross-space / cross-tenant no dispatch", () => {
  it("override MyFamily não afeta marketing/solar/particular", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "So MyFamily {{ticket.number}}",
      bodyTemplate: "<p>mf</p>",
    });
    const form = getTicketForm(SPACE)!;
    for (const space of ["marketing", "solar", "particular"] as const) {
      const ticket = {
        ...previewTicketOpenedFixture(SPACE),
        space,
      };
      const out = await renderTicketOpenedForDispatch({
        tenantId: TENANT,
        space,
        ticket,
        cfg: form,
        panelUrl: "https://leadforgedigital.com.br/x",
      });
      expect(out.templateSource).toBe("SYSTEM");
      expect(out.fallbackReason).toBe("OVERRIDE_NOT_FOUND");
      expect(out.subject).not.toMatch(/^So MyFamily/);
    }
  });

  it("outro tenant não recebe override", async () => {
    setEmailTemplateOverridesEnabledForTests(true);
    await saveSpaceEmailTemplateOverride(TENANT, SPACE, "ticket.opened", {
      subjectTemplate: "Leadforge only {{ticket.number}}",
      bodyTemplate: "<p>x</p>",
    });
    const form = getTicketForm(SPACE)!;
    const ticket = previewTicketOpenedFixture(SPACE);
    const out = await renderTicketOpenedForDispatch({
      tenantId: "outro-tenant-9c",
      space: SPACE,
      ticket,
      cfg: form,
      panelUrl: "https://leadforgedigital.com.br/x",
    });
    expect(out.templateSource).toBe("SYSTEM");
    expect(out.fallbackReason).toBe("OVERRIDE_NOT_FOUND");
  });
});
