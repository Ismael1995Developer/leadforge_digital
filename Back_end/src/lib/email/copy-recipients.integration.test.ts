/**
 * Destinatários de cópia normalizados + dual resolve (Etapa 5).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { randomUUID } from "crypto";
import { prisma } from "@backend/lib/prisma";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  createEmailCopyRecipient,
  updateEmailCopyRecipient,
} from "@backend/lib/email/copy-recipients";
import { saveSpaceEmailEventConfig } from "@backend/lib/email/space-event-config";

const TENANT = "leadforge";
const DEDICATED = "myfamily";
const MULTI = "marketing";
const CC_LEGACY = "legacy@empresa.test";
const recipientIds: string[] = [];
const clientIds: string[] = [];

async function makeClient(space: string, name: string) {
  const c = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space,
      companyName: name,
      status: "ACTIVE",
    },
  });
  clientIds.push(c.id);
  return c;
}

beforeEach(async () => {
  await prisma.emailCopyRecipientEvent.deleteMany({
    where: { recipient: { tenantId: TENANT } },
  });
  await prisma.emailCopyRecipient.deleteMany({ where: { tenantId: TENANT } });
  await prisma.spaceEmailEventConfig.deleteMany({
    where: {
      tenantId: TENANT,
      eventKey: { in: ["ticket.opened", "ticket.queue_entered"] },
    },
  });
});

afterEach(async () => {
  if (recipientIds.length) {
    await prisma.emailCopyRecipientEvent.deleteMany({
      where: { recipientId: { in: [...recipientIds] } },
    });
    await prisma.emailCopyRecipient.deleteMany({
      where: { id: { in: recipientIds.splice(0) } },
    });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({
      where: { id: { in: clientIds.splice(0) } },
    });
  }
  await prisma.spaceEmailEventConfig.deleteMany({
    where: {
      tenantId: TENANT,
      eventKey: { in: ["ticket.opened", "ticket.queue_entered"] },
    },
  });
});

describe("DEDICATED_CLIENT recipients", () => {
  it("recipient Space-wide com eventos independentes", async () => {
    const r = await createEmailCopyRecipient(TENANT, DEDICATED, {
      name: "Gisele",
      email: `gisele-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(r.id);

    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.opened",
          tenantId: TENANT,
          space: DEDICATED,
          to: "equipe@x.test",
        })
      ).cc,
    ).toEqual([r.email]);
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.queue_entered",
          tenantId: TENANT,
          space: DEDICATED,
          to: "equipe@x.test",
        })
      ).cc,
    ).toEqual([]);

    await updateEmailCopyRecipient(TENANT, DEDICATED, r.id, {
      eventKeys: ["ticket.opened", "ticket.queue_entered"],
    });
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.queue_entered",
          tenantId: TENANT,
          space: DEDICATED,
          to: "equipe@x.test",
        })
      ).source,
    ).toBe("recipients");
  });

  it("recusa clientId em DEDICATED", async () => {
    const client = await makeClient(DEDICATED, "Não deve");
    await expect(
      createEmailCopyRecipient(TENANT, DEDICATED, {
        name: "X",
        email: `x-${randomUUID().slice(0, 8)}@mf.test`,
        clientId: client.id,
      }),
    ).rejects.toThrow(/só do Space/i);
  });
});

describe("MULTI_CLIENT isolation", () => {
  it("Client A recebe; Client B não; Space-wide entra nos dois", async () => {
    const a = await makeClient(MULTI, `Cliente A ${randomUUID().slice(0, 6)}`);
    const b = await makeClient(MULTI, `Cliente B ${randomUUID().slice(0, 6)}`);

    const team = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Equipe LF",
      email: `team-${randomUUID().slice(0, 8)}@lf.test`,
      clientId: null,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(team.id);

    const ra = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Stakeholder A",
      email: `a-${randomUUID().slice(0, 8)}@cli.test`,
      clientId: a.id,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(ra.id);

    const rb = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Stakeholder B",
      email: `b-${randomUUID().slice(0, 8)}@cli.test`,
      clientId: b.id,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(rb.id);

    const forA = await resolveEmailDispatch({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: MULTI,
      to: "to@x.test",
      clientId: a.id,
    });
    expect(forA.source).toBe("recipients");
    expect(forA.cc.sort()).toEqual([ra.email, team.email].sort());
    expect(forA.cc).not.toContain(rb.email);

    const forB = await resolveEmailDispatch({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: MULTI,
      to: "to@x.test",
      clientId: b.id,
    });
    expect(forB.cc.sort()).toEqual([rb.email, team.email].sort());
    expect(forB.cc).not.toContain(ra.email);
  });

  it("Client de outro Space é recusado", async () => {
    const alien = await makeClient(DEDICATED, "Alien");
    await expect(
      createEmailCopyRecipient(TENANT, MULTI, {
        name: "X",
        email: `x-${randomUUID().slice(0, 8)}@lf.test`,
        clientId: alien.id,
      }),
    ).rejects.toThrow(/inválido para este Space/i);
  });
});

describe("legacy fallback + precedence", () => {
  it("sem recipient: usa ccEmails legado", async () => {
    await saveSpaceEmailEventConfig(TENANT, DEDICATED, "ticket.opened", {
      ccEmails: [CC_LEGACY],
    });
    const r = await resolveEmailDispatch({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: DEDICATED,
      to: "to@x.test",
    });
    expect(r).toEqual({
      cc: [CC_LEGACY],
      source: "legacy",
      senderProfile: "SUPPORT",
    });
  });

  it("com recipient: não soma legado (sem duplicar)", async () => {
    await saveSpaceEmailEventConfig(TENANT, DEDICATED, "ticket.opened", {
      ccEmails: [CC_LEGACY],
    });
    const r = await createEmailCopyRecipient(TENANT, DEDICATED, {
      name: "Novo",
      email: `novo-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(r.id);

    const out = await resolveEmailDispatch({
      eventKey: "ticket.opened",
      tenantId: TENANT,
      space: DEDICATED,
      to: "to@x.test",
    });
    expect(out.source).toBe("recipients");
    expect(out.cc).toEqual([r.email]);
    expect(out.cc).not.toContain(CC_LEGACY);
  });

  it("recipient desativado não entra; TO removido do CC", async () => {
    const r = await createEmailCopyRecipient(TENANT, DEDICATED, {
      name: "Off",
      email: `off-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(r.id);
    await updateEmailCopyRecipient(TENANT, DEDICATED, r.id, { active: false });

    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.opened",
          tenantId: TENANT,
          space: DEDICATED,
          to: "to@x.test",
        })
      ).cc,
    ).toEqual([]);

    const live = await createEmailCopyRecipient(TENANT, DEDICATED, {
      name: "Same as TO",
      email: "mesmo-to@x.test",
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(live.id);
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.opened",
          tenantId: TENANT,
          space: DEDICATED,
          to: "mesmo-to@x.test",
        })
      ).cc,
    ).toEqual([]);
  });

  it("NO_CC approval_requested nunca retorna CC", async () => {
    const r = await createEmailCopyRecipient(TENANT, DEDICATED, {
      name: "X",
      email: `x-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["ticket.opened"],
    });
    recipientIds.push(r.id);
    // força linha no banco (API/serviço bloquearia)
    await prisma.emailCopyRecipientEvent.create({
      data: { recipientId: r.id, eventKey: "ticket.approval_requested" },
    });
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.approval_requested",
          tenantId: TENANT,
          space: DEDICATED,
          to: "aprovador@x.test",
        })
      ).cc,
    ).toEqual([]);
  });

  it("RESERVED / eventKey inválido", async () => {
    await expect(
      createEmailCopyRecipient(TENANT, DEDICATED, {
        name: "X",
        email: `x-${randomUUID().slice(0, 8)}@mf.test`,
        eventKeys: ["ticket.sla_at_risk"],
      }),
    ).rejects.toThrow();
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.invented",
          tenantId: TENANT,
          space: DEDICATED,
          to: "a@x.test",
        })
      ).cc,
    ).toEqual([]);
  });
});
