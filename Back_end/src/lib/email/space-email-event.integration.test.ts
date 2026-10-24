/**
 * SpaceEmailEventConfig + resolveEmailDispatch + piloto ticket.opened (CC).
 *
 * SMTP mockado no contrato real; Postgres real (TEST_DATABASE_URL).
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
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  clearSpaceEmailEventConfig,
  saveSpaceEmailEventConfig,
} from "@backend/lib/email/space-event-config";
import { createTicket } from "@backend/lib/tickets/repository";
import { deliverOpeningEmail } from "@backend/lib/tickets/opening-email";
import { saveTicketNotificationConfig } from "@backend/lib/tickets/notification-config";
import type { PublicTicketInput } from "@backend/lib/tickets/validation";

const SPACE = "myfamily";
const OTHER = "marketing";
const TENANT = "leadforge";
const EQUIPE = "atendimento@equipe.test";
const CC1 = "gestor@empresa.test";
const CC2 = "ti@empresa.test";
const SOLICITANTE = "solicitante.secreto@cliente.test";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];

async function novaOS() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: "Relatório não abre",
    requesterName: "Joana",
    requesterEmail: SOLICITANTE,
    priority: "HIGH",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  await prisma.spaceEmailEventConfig.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
  await saveTicketNotificationConfig(TENANT, SPACE, {
    newTicketEmail: EQUIPE,
  });
});

afterEach(async () => {
  if (ticketIds.length) {
    await prisma.ticketEmailAttempt.deleteMany({
      where: { delivery: { ticketId: { in: [...ticketIds] } } },
    });
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: [...ticketIds] } },
    });
    await prisma.ticket.deleteMany({
      where: { id: { in: ticketIds.splice(0) } },
    });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds.splice(0) } } });
  }
  await prisma.spaceEmailEventConfig.deleteMany({
    where: { tenantId: TENANT, eventKey: "ticket.opened" },
  });
  // O beforeEach grava o e-mail da equipe; sem apagar aqui, ele vaza para o
  // próximo arquivo do gate serial (ex.: avisos-abertura espera "nada
  // gravado" para leadforge/myfamily e falhava conforme a ordem dos arquivos).
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: TENANT, space: SPACE },
  });
});

describe("resolveEmailDispatch", () => {
  it("sem config → cc vazio", async () => {
    expect(
      await resolveEmailDispatch({
        eventKey: "ticket.opened",
        tenantId: TENANT,
        space: SPACE,
        to: EQUIPE,
      }),
    ).toEqual({
      cc: [],
      source: "none",
      senderProfile: "SUPPORT",
    });
  });

  it("config do Space injeta CC e remove igualdade com TO", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1, EQUIPE],
    });
    expect(
      await resolveEmailDispatch({
        eventKey: "ticket.opened",
        tenantId: TENANT,
        space: SPACE,
        to: EQUIPE,
      }),
    ).toEqual({
      cc: [CC1],
      source: "legacy",
      senderProfile: "SUPPORT",
    });
  });

  it("config de um Space não vaza para outro", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1],
    });
    expect(
      await resolveEmailDispatch({
        eventKey: "ticket.opened",
        tenantId: TENANT,
        space: OTHER,
        to: EQUIPE,
      }),
    ).toEqual({
      cc: [],
      source: "none",
      senderProfile: "SUPPORT",
    });
  });
});

describe("ticket.opened — piloto CC", () => {
  it("sem config: sendEmail sem cc (comportamento atual)", async () => {
    const ticket = await novaOS();
    await expect(
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
    ).resolves.toMatchObject({
      outcome: "SENT",
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const call = vi.mocked(sendEmail).mock.calls[0][0];
    expect(call.to).toEqual([EQUIPE]);
    expect(call.replyTo).toBe(SOLICITANTE);
    expect(call.senderProfile).toBe("SUPPORT");
    expect(call.cc).toBeUndefined();
  });

  it("com config MyFamily: TO equipe, replyTo solicitante, CC do Space", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1, CC2],
    });
    const ticket = await novaOS();
    await expect(
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
    ).resolves.toMatchObject({
      outcome: "SENT",
    });
    const call = vi.mocked(sendEmail).mock.calls[0][0];
    expect(call.to).toEqual([EQUIPE]);
    expect(call.replyTo).toBe(SOLICITANTE);
    expect(call.senderProfile).toBe("SUPPORT");
    expect(call.cc).toEqual([CC1, CC2]);
  });

  it("CC não interfere em Delivery / concorrência / reenvio", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1],
    });
    const ticket = await novaOS();
    const rs = await Promise.all([
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
    ]);
    expect(rs.filter((r) => r.outcome === "SENT")).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEmail).mock.calls[0][0].cc).toEqual([CC1]);

    const segunda = await deliverOpeningEmail(ticket.id, {
      trigger: "CREATE",
    });
    expect(segunda.outcome).toBe("ALREADY_SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("falha SMTP preserva FAILED e reenvio usa CC atual", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1],
    });
    const ticket = await novaOS();
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "smtp down",
    });
    await expect(
      deliverOpeningEmail(ticket.id, { trigger: "CREATE" }),
    ).resolves.toMatchObject({
      outcome: "FAILED",
    });

    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1, CC2],
    });
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: true });
    await expect(
      deliverOpeningEmail(ticket.id, {
        trigger: "RESEND",
        requestedById: "admin",
      }),
    ).resolves.toMatchObject({ outcome: "SENT" });
    expect(vi.mocked(sendEmail).mock.calls.at(-1)?.[0].cc).toEqual([CC1, CC2]);
  });

  it("clear restaura fallback sem CC", async () => {
    await saveSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened", {
      ccEmails: [CC1],
    });
    await clearSpaceEmailEventConfig(TENANT, SPACE, "ticket.opened");
    const ticket = await novaOS();
    await deliverOpeningEmail(ticket.id, { trigger: "CREATE" });
    expect(vi.mocked(sendEmail).mock.calls[0][0].cc).toBeUndefined();
  });
});
