/**
 * Etapa 7 — resolveEmailDispatch para eventos comerciais.
 * SMTP mockado; sem .env / sem envio real.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "crypto";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  createEmailCopyRecipient,
  updateEmailCopyRecipient,
} from "@backend/lib/email/copy-recipients";
import { saveSpaceEmailEventConfig } from "@backend/lib/email/space-event-config";

const TENANT = "leadforge";
const MULTI = "marketing";
const OTHER = "solar";
const recipientIds: string[] = [];
const clientIds: string[] = [];

async function makeClient(space: string) {
  const c = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space,
      companyName: `Cli ${randomUUID().slice(0, 8)}`,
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
      eventKey: {
        in: [
          "proposal.sent",
          "contract.sent",
          "billing.charge_issued",
          "crm.deal_manual",
        ],
      },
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
});

describe("comerciais — senderProfile + CC policy", () => {
  it("proposal.sent / contract.sent: PROPOSALS + NO_CC mesmo com recipient", async () => {
    const r = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Gestor",
      email: `gestor-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["billing.charge_issued", "crm.deal_manual"],
    });
    recipientIds.push(r.id);
    // Tentativa direta no banco (API bloquearia NO_CC) — defense in depth.
    await prisma.emailCopyRecipientEvent.create({
      data: { recipientId: r.id, eventKey: "proposal.sent" },
    });
    await prisma.emailCopyRecipientEvent.create({
      data: { recipientId: r.id, eventKey: "contract.sent" },
    });

    const proposal = await resolveEmailDispatch({
      eventKey: "proposal.sent",
      tenantId: TENANT,
      space: MULTI,
      to: "cliente@x.test",
      clientId: null,
    });
    expect(proposal).toMatchObject({
      cc: [],
      senderProfile: "PROPOSALS",
      source: "none",
    });

    const contract = await resolveEmailDispatch({
      eventKey: "contract.sent",
      tenantId: TENANT,
      space: MULTI,
      to: "cliente@x.test",
      clientId: null,
    });
    expect(contract).toMatchObject({
      cc: [],
      senderProfile: "PROPOSALS",
      source: "none",
    });
  });

  it("billing.charge_issued: FINANCE + Space-wide + Client; outro Client/Space isolados", async () => {
    const clientA = await makeClient(MULTI);
    const clientB = await makeClient(MULTI);

    const team = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Financeiro Space",
      email: `fin-space-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["billing.charge_issued"],
    });
    recipientIds.push(team.id);

    const forA = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Fin A",
      email: `fin-a-${randomUUID().slice(0, 8)}@mf.test`,
      clientId: clientA.id,
      eventKeys: ["billing.charge_issued"],
    });
    recipientIds.push(forA.id);

    const forB = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Fin B",
      email: `fin-b-${randomUUID().slice(0, 8)}@mf.test`,
      clientId: clientB.id,
      eventKeys: ["billing.charge_issued"],
    });
    recipientIds.push(forB.id);

    await saveSpaceEmailEventConfig(TENANT, OTHER, "billing.charge_issued", {
      ccEmails: ["outro-space@x.test"],
    });

    const hitA = await resolveEmailDispatch({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: MULTI,
      to: "pagador@x.test",
      clientId: clientA.id,
    });
    expect(hitA.senderProfile).toBe("FINANCE");
    expect(hitA.source).toBe("recipients");
    expect(hitA.cc.sort()).toEqual([team.email, forA.email].sort());
    expect(hitA.cc).not.toContain(forB.email);

    const otherSpace = await resolveEmailDispatch({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: OTHER,
      to: "pagador@x.test",
    });
    expect(otherSpace.cc).toEqual(["outro-space@x.test"]);
    expect(otherSpace.senderProfile).toBe("FINANCE");

    const dedupe = await resolveEmailDispatch({
      eventKey: "billing.charge_issued",
      tenantId: TENANT,
      space: MULTI,
      to: team.email,
      clientId: clientA.id,
    });
    expect(dedupe.cc).not.toContain(team.email);
  });

  it("crm.deal_manual: CONTACT + recipients; TO removido do CC", async () => {
    const client = await makeClient(MULTI);
    const r = await createEmailCopyRecipient(TENANT, MULTI, {
      name: "Comercial",
      email: `crm-${randomUUID().slice(0, 8)}@mf.test`,
      eventKeys: ["crm.deal_manual"],
    });
    recipientIds.push(r.id);

    const hit = await resolveEmailDispatch({
      eventKey: "crm.deal_manual",
      tenantId: TENANT,
      space: MULTI,
      to: "destino@x.test",
      clientId: client.id,
    });
    expect(hit.senderProfile).toBe("CONTACT");
    expect(hit.cc).toEqual([r.email]);

    await updateEmailCopyRecipient(TENANT, MULTI, r.id, {
      email: "destino@x.test",
    });
    const self = await resolveEmailDispatch({
      eventKey: "crm.deal_manual",
      tenantId: TENANT,
      space: MULTI,
      to: "destino@x.test",
      clientId: client.id,
    });
    expect(self.cc).toEqual([]);
  });

  it("API de recipients recusa eventKeys NO_CC (proposal/contract)", async () => {
    await expect(
      createEmailCopyRecipient(TENANT, MULTI, {
        name: "X",
        email: `x-${randomUUID().slice(0, 8)}@mf.test`,
        eventKeys: ["proposal.sent"],
      }),
    ).rejects.toThrow(/não aceita|poder de ação|CC bloqueado/i);
    await expect(
      createEmailCopyRecipient(TENANT, MULTI, {
        name: "Y",
        email: `y-${randomUUID().slice(0, 8)}@mf.test`,
        eventKeys: ["contract.sent"],
      }),
    ).rejects.toThrow(/não aceita|poder de ação|CC bloqueado|assin/i);
  });
});
