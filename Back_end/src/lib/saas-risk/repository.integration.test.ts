/**
 * Risco de cancelamento (Feature-021.4): lê fatos reais e o aviso à equipe é
 * idempotente por organização e semana.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { alertHighRisk, listOrganizationRisks } from "./repository";

const RUN = `rk${Date.now()}`;
const tenantIds: string[] = [];
const userIds: string[] = [];
const orgIds: string[] = [];

async function org(createdAt: Date, lastLoginAt: Date | null) {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId, createdAt },
  });
  orgIds.push(o.id);
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: RUN,
      role: "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
      lastLoginAt,
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role: "owner", active: true },
  });
  return { id: o.id, tenantId };
}

afterAll(async () => {
  await prisma.notification.deleteMany({
    where: { entityType: "saas_organization", entityId: { in: orgIds } },
  });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("risco de cancelamento (021.4)", () => {
  it("cliente que sumiu e não usa fica alto; o ativo fica baixo", async () => {
    const now = new Date("2026-11-11T12:00:00Z");
    const parado = await org(
      new Date("2026-08-01T00:00:00Z"),
      new Date("2026-09-01T00:00:00Z"),
    );
    const ativo = await org(
      new Date("2026-08-01T00:00:00Z"),
      new Date("2026-11-10T00:00:00Z"),
    );
    await prisma.crmContact.createMany({
      data: [1, 2, 3].map((n) => ({
        tenantId: ativo.tenantId,
        space: "marketing",
        name: `${RUN} ${n}`,
        createdAt: new Date("2026-11-05T00:00:00Z"),
      })),
    });
    const lista = await listOrganizationRisks(prisma, now);
    const a = lista.find((r) => r.organizationId === parado.id);
    const b = lista.find((r) => r.organizationId === ativo.id);
    expect(a?.level).toBe("high");
    expect(a?.reasons.length).toBeGreaterThan(0);
    expect(b?.level).toBe("low");
    await prisma.crmContact.deleteMany({ where: { tenantId: ativo.tenantId } });
  });

  it("aviso à equipe é idempotente na mesma semana", async () => {
    const now = new Date("2026-11-11T12:00:00Z");
    const parado = await org(
      new Date("2026-08-01T00:00:00Z"),
      new Date("2026-09-01T00:00:00Z"),
    );
    const master = await prisma.user.create({
      data: {
        email: `${randomUUID()}@${RUN}.test`,
        password: "x",
        name: RUN,
        role: "admin",
        kind: "HUMAN",
        isMasterAdmin: true,
      },
    });
    userIds.push(master.id);
    const um = await alertHighRisk(prisma, now);
    expect(um.high).toBeGreaterThan(0);
    const antes = await prisma.notification.count({
      where: { entityId: parado.id, userId: master.id },
    });
    expect(antes).toBe(1);
    await alertHighRisk(prisma, now);
    const depois = await prisma.notification.count({
      where: { entityId: parado.id, userId: master.id },
    });
    expect(depois).toBe(1);
    await prisma.notification.deleteMany({ where: { userId: master.id } });
  });
});
