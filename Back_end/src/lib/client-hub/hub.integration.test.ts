/**
 * Convite, vínculo e decisão do Hub. Só no banco de teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/client-hub/hub.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { loadHubHome } from "./access";
import { decideHubDelivery } from "./decisions";
import { HubError } from "./errors";
import {
  acceptClientHubInvite,
  createClientHubInvite,
  hashInviteToken,
  revokeClientHubInvite,
} from "./invite";

requireTestDatabaseUrl();

const RUN = `hub14-${Date.now()}`;
const SECRET = `sigilo-${RUN}`;
const PRICE = "4321.09";

const userIds: string[] = [];
const planIds: string[] = [];
let productId = "";
let versionId = "";
let adminId = "";
let ownerId = "";
let otherId = "";
let masterId = "";
let orgId = "";
let otherOrgId = "";
let clientId = "";
let otherClientId = "";
let visiblePlanId = "";

async function pessoa(opts: {
  role: "admin" | "colaborador";
  master?: boolean;
  name: string;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: opts.name,
      role: opts.role,
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: opts.master === true,
      emailVerifiedAt: new Date(),
    },
  });
  userIds.push(user.id);
  return user;
}

async function bind(userId: string, organizationId: string) {
  await prisma.saasProvision.create({
    data: {
      idempotencyKey: provisionIdempotencyKey(userId, SIGNUP_PRODUCT_KEY),
      organizationId,
      productId,
      offerVersionId: versionId,
    },
  });
}

beforeAll(async () => {
  const product = await prisma.saasProduct.create({
    data: { key: RUN, name: RUN },
  });
  productId = product.id;
  const version = await prisma.saasOfferVersion.create({
    data: {
      productId,
      versionNumber: 1,
      limitsApproved: false,
      snapshot: {},
    },
  });
  versionId = version.id;
  const org = await prisma.saasOrganization.create({
    data: { name: `${RUN} A` },
  });
  const otherOrg = await prisma.saasOrganization.create({
    data: { name: `${RUN} B` },
  });
  orgId = org.id;
  otherOrgId = otherOrg.id;

  const admin = await pessoa({ role: "admin", name: "Interno" });
  const owner = await pessoa({ role: "colaborador", name: "Titular" });
  const other = await pessoa({ role: "colaborador", name: "Outra" });
  const master = await pessoa({ role: "admin", master: true, name: "Master" });
  adminId = admin.id;
  ownerId = owner.id;
  otherId = other.id;
  masterId = master.id;
  await bind(ownerId, orgId);
  await bind(otherId, otherOrgId);

  const client = await prisma.client.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      companyName: `${RUN} cliente`,
      email: owner.email,
      notes: SECRET,
      phone: "11988887777",
    },
  });
  const otherClient = await prisma.client.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      companyName: `${RUN} outro`,
      email: owner.email,
    },
  });
  clientId = client.id;
  otherClientId = otherClient.id;
  await prisma.contractedService.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      clientId,
      serviceId: `${RUN}-srv`,
      serviceName: "Site",
      status: "ACTIVE",
      price: PRICE,
    },
  });
  const visible = await prisma.projectPlan.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      clientId,
      name: `${RUN}-entrega`,
      objective: SECRET,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: new Date("2026-12-15T00:00:00.000Z"),
      ticketPortalVisible: true,
      planningRevision: 3,
      stages: {
        create: [
          {
            tenantId: "leadforge",
            space: "marketing",
            code: "DEVELOPMENT",
            label: "Execução",
            position: 1,
            status: "DONE",
          },
          {
            tenantId: "leadforge",
            space: "marketing",
            code: "QA",
            label: "Testes",
            position: 2,
            status: "IN_PROGRESS",
          },
        ],
      },
    },
  });
  const hidden = await prisma.projectPlan.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      clientId,
      name: `${RUN}-interno`,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: new Date("2026-12-20T00:00:00.000Z"),
      ticketPortalVisible: false,
    },
  });
  visiblePlanId = visible.id;
  planIds.push(visible.id, hidden.id);
});

afterAll(async () => {
  if (!orgId) return;
  await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  await prisma.clientHubInvite.deleteMany({
    where: { organizationId: { in: [orgId, otherOrgId] } },
  });
  await prisma.contractedService.deleteMany({
    where: { clientId: { in: [clientId, otherClientId] } },
  });
  if (clientId) {
    await prisma.client.deleteMany({
      where: { id: { in: [clientId, otherClientId] } },
    });
  }
  const staleOrgs = await prisma.saasOrganization.findMany({
    where: { name: { startsWith: "hub14-" } },
    select: { id: true },
  });
  const organizationIds = [
    ...new Set([orgId, otherOrgId, ...staleOrgs.map((row) => row.id)]),
  ];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
    await tx.saasProvision.deleteMany({
      where: { organizationId: { in: organizationIds } },
    });
    await tx.saasOrganization.deleteMany({
      where: { id: { in: organizationIds } },
    });
    await tx.saasOfferVersion.deleteMany({
      where: { product: { key: { startsWith: "hub14-" } } },
    });
    await tx.saasProduct.deleteMany({
      where: { key: { startsWith: "hub14-" } },
    });
  });
  await prisma.user.deleteMany({
    where: { email: { contains: "@hub14-" } },
  });
});

describe("convite e decisão do Hub", () => {
  it("colaborador não cria convite e o token não fica cru", async () => {
    await expect(
      createClientHubInvite({
        actorId: ownerId,
        organizationId: orgId,
        clientId,
      }),
    ).rejects.toMatchObject({ code: "NOT_INTERNAL" });

    const created = await createClientHubInvite({
      actorId: adminId,
      organizationId: orgId,
      clientId,
    });
    const row = await prisma.clientHubInvite.findUniqueOrThrow({
      where: { id: created.inviteId },
    });
    expect(row.tokenHash).toBe(hashInviteToken(created.token));
    expect(row.tokenHash).not.toBe(created.token);
    expect(JSON.stringify(row)).not.toContain(created.token);
    const audit = await prisma.clientHubAudit.findMany({
      where: { inviteId: created.inviteId },
    });
    expect(audit.map((item) => item.kind)).toEqual(["CREATED"]);
    await revokeClientHubInvite({
      actorId: adminId,
      inviteId: created.inviteId,
    });
  });

  it("organização errada, convite vencido, usado e revogado não vinculam", async () => {
    const wrong = await createClientHubInvite({
      actorId: adminId,
      organizationId: orgId,
      clientId,
    });
    await expect(
      acceptClientHubInvite({ userId: otherId, token: wrong.token }),
    ).rejects.toMatchObject({ code: "INVITE_WRONG_ORG" });
    expect(
      await prisma.clientHubLink.count({ where: { organizationId: orgId } }),
    ).toBe(0);
    await revokeClientHubInvite({ actorId: adminId, inviteId: wrong.inviteId });
    await expect(
      acceptClientHubInvite({ userId: ownerId, token: wrong.token }),
    ).rejects.toMatchObject({ code: "INVITE_REVOKED" });

    const expired = await createClientHubInvite({
      actorId: adminId,
      organizationId: orgId,
      clientId,
      now: new Date("2020-01-01T00:00:00.000Z"),
    });
    await expect(
      acceptClientHubInvite({
        userId: ownerId,
        token: expired.token,
        now: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ code: "INVITE_EXPIRED" });
    await revokeClientHubInvite({
      actorId: adminId,
      inviteId: expired.inviteId,
    });

    const once = await createClientHubInvite({
      actorId: adminId,
      organizationId: orgId,
      clientId,
    });
    await acceptClientHubInvite({ userId: ownerId, token: once.token });
    await expect(
      acceptClientHubInvite({ userId: ownerId, token: once.token }),
    ).rejects.toMatchObject({ code: "INVITE_USED" });
    const link = await prisma.clientHubLink.findUniqueOrThrow({
      where: { organizationId: orgId },
    });
    expect(link.clientId).toBe(clientId);
    expect(link.clientId).not.toBe(otherClientId);
    const kinds = await prisma.clientHubAudit.findMany({
      where: { inviteId: once.inviteId },
      orderBy: { createdAt: "asc" },
    });
    expect(kinds.map((item) => item.kind)).toEqual(["CREATED", "ACCEPTED"]);
  });

  it("sem vínculo a lista fica vazia; com vínculo não vaza dinheiro nem outro cliente", async () => {
    const foreign = await loadHubHome(otherId);
    expect(foreign.linked).toBe(false);
    expect(foreign.projects).toEqual([]);
    expect(foreign.emptyMessage).toMatch(/Free/);

    const home = await loadHubHome(ownerId);
    const encoded = JSON.stringify(home);
    expect(encoded).not.toContain(SECRET);
    expect(encoded).not.toContain(PRICE);
    expect(encoded).not.toContain("11988887777");
    expect(home.linked).toBe(true);
    expect(home.clientName).toBe(`${RUN} cliente`);
    expect(home.canApprove).toBe(true);
    expect(home.projects).toHaveLength(2);
    const delivery = home.projects.find((item) => item.deliveryVisible);
    expect(delivery?.progressPercent).toBe(50);
    expect(delivery?.id).toBe(visiblePlanId);
  });

  it("outra organização e o Master não decidem; a mesma versão não decide duas vezes", async () => {
    await expect(
      decideHubDelivery({
        userId: masterId,
        body: { projectId: visiblePlanId, decision: "APPROVE" },
      }),
    ).rejects.toMatchObject({ code: "MASTER_BLOCKED" });

    await expect(
      decideHubDelivery({
        userId: otherId,
        body: { projectId: visiblePlanId, decision: "APPROVE" },
      }),
    ).rejects.toMatchObject({ code: "NOT_LINKED" });

    await expect(
      decideHubDelivery({
        userId: ownerId,
        body: { projectId: visiblePlanId, decision: "REQUEST_CHANGES" },
      }),
    ).rejects.toMatchObject({ code: "COMMENT_REQUIRED" });

    const hiddenId = planIds.find((id) => id !== visiblePlanId) ?? "";
    await expect(
      decideHubDelivery({
        userId: ownerId,
        body: { projectId: hiddenId, decision: "APPROVE" },
      }),
    ).rejects.toMatchObject({ code: "DELIVERY_NOT_FOUND" });

    const results = await Promise.allSettled([
      decideHubDelivery({
        userId: ownerId,
        body: { projectId: visiblePlanId, decision: "APPROVE" },
      }),
      decideHubDelivery({
        userId: ownerId,
        body: {
          projectId: visiblePlanId,
          decision: "REQUEST_CHANGES",
          comment: "Ajustar a capa",
        },
      }),
    ]);
    const ok = results.filter((item) => item.status === "fulfilled");
    const denied = results.filter((item) => item.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(denied).toHaveLength(1);
    const reason = (denied[0] as PromiseRejectedResult).reason as HubError;
    expect(reason.code).toBe("ALREADY_DECIDED");

    const home = await loadHubHome(ownerId);
    const delivery = home.projects.find((item) => item.id === visiblePlanId);
    expect(delivery?.decisions).toHaveLength(1);
    expect(delivery?.decisions[0]?.version).toBe(3);
    expect(delivery?.version).toBe(3);
    expect(JSON.stringify(home)).not.toContain(PRICE);
  });

  it("vínculo já aceito não gera outro e a revisão nova volta a poder ser decidida", async () => {
    await expect(
      createClientHubInvite({
        actorId: adminId,
        organizationId: orgId,
        clientId,
      }),
    ).rejects.toMatchObject({ code: "ALREADY_LINKED" });

    const planted = await prisma.clientHubInvite.create({
      data: {
        organizationId: orgId,
        clientId,
        tenantId: "leadforge",
        space: "marketing",
        tokenHash: hashInviteToken(`${RUN}-token-extra-123456`),
        expiresAt: new Date(Date.now() + 60_000),
        createdById: adminId,
      },
    });
    await expect(
      acceptClientHubInvite({
        userId: ownerId,
        token: `${RUN}-token-extra-123456`,
      }),
    ).rejects.toMatchObject({ code: "ALREADY_LINKED" });
    const still = await prisma.clientHubInvite.findUniqueOrThrow({
      where: { id: planted.id },
    });
    expect(still.acceptedAt).toBeNull();

    await prisma.projectPlan.update({
      where: { id: visiblePlanId },
      data: { planningRevision: 4 },
    });
    const again = await decideHubDelivery({
      userId: ownerId,
      body: { projectId: visiblePlanId, decision: "APPROVE" },
    });
    expect(again.version).toBe(4);
    const home = await loadHubHome(ownerId);
    const delivery = home.projects.find((item) => item.id === visiblePlanId);
    expect(delivery?.version).toBe(4);
    expect(delivery?.decisions.map((item) => item.version).sort()).toEqual([
      3, 4,
    ]);

    const cancelled = await prisma.projectPlan.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        clientId,
        name: `${RUN}-cancelado`,
        objective: SECRET,
        startDate: new Date("2026-11-01T00:00:00.000Z"),
        endDate: new Date("2026-12-20T00:00:00.000Z"),
        ticketPortalVisible: true,
        cancelledAt: new Date(),
        cancelReason: "encerrado",
      },
    });
    planIds.push(cancelled.id);
    const after = await loadHubHome(ownerId);
    expect(after.projects.some((item) => item.id === cancelled.id)).toBe(false);
    expect(JSON.stringify(after)).not.toContain(SECRET);
  });
});
