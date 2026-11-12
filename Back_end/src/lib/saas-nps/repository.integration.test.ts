/**
 * Pesquisa de satisfação (Feature-021.3): uma resposta por pessoa e trimestre,
 * devida só depois de 14 dias de conta, e onboarding derivado de fatos.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { loadOnboarding } from "@backend/lib/saas-onboarding/checklist";
import { npsStatus, submitNps } from "./repository";

const RUN = `nps${Date.now()}`;
const tenantIds: string[] = [];
const userIds: string[] = [];

async function setup(createdAt: Date) {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const org = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId },
  });
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: RUN,
      role: "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role: "owner", active: true, createdAt },
  });
  return { tenantId, organizationId: org.id, userId: user.id };
}

afterAll(async () => {
  await prisma.saasNpsResponse.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("pesquisa de satisfação (021.3)", () => {
  it("conta nova não recebe; depois de 14 dias recebe; responder é idempotente", async () => {
    const now = new Date("2026-11-11T12:00:00Z");
    const nova = await setup(new Date("2026-11-05T12:00:00Z"));
    expect((await npsStatus(prisma, { ...nova, now })).due).toBe(false);

    const antiga = await setup(new Date("2026-10-01T12:00:00Z"));
    const s = await npsStatus(prisma, { ...antiga, now });
    expect(s).toEqual({ due: true, quarter: "2026-Q4" });

    expect(
      await submitNps(prisma, { ...antiga, score: 9, comment: "ok", now }),
    ).toEqual({ created: true });
    // Reenvio com outra nota: não duplica nem altera.
    expect(await submitNps(prisma, { ...antiga, score: 1, now })).toEqual({
      created: false,
    });
    const rows = await prisma.saasNpsResponse.findMany({
      where: { userId: antiga.userId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].score).toBe(9);
    expect((await npsStatus(prisma, { ...antiga, now })).due).toBe(false);
    // Outro trimestre volta a ser devida.
    const depois = new Date("2027-01-20T12:00:00Z");
    expect((await npsStatus(prisma, { ...antiga, now: depois })).due).toBe(
      true,
    );
  });

  it("nota fora de 0–10 é barrada pelo banco", async () => {
    const t = await setup(new Date("2026-10-01T12:00:00Z"));
    await expect(
      prisma.saasNpsResponse.create({
        data: {
          organizationId: t.organizationId,
          userId: t.userId,
          quarter: "2026-Q4",
          score: 11,
        },
      }),
    ).rejects.toThrow();
  });

  it("onboarding: fatos só do próprio tenant", async () => {
    const a = await setup(new Date("2026-10-01T12:00:00Z"));
    const b = await setup(new Date("2026-10-01T12:00:00Z"));
    await prisma.crmContact.create({
      data: {
        tenantId: a.tenantId,
        space: "marketing",
        name: `${RUN} contato`,
      },
    });
    const da = await loadOnboarding(prisma, a.tenantId);
    const db = await loadOnboarding(prisma, b.tenantId);
    expect(da.steps.find((s) => s.key === "contact")?.done).toBe(true);
    expect(db.steps.find((s) => s.key === "contact")?.done).toBe(false);
    await prisma.crmContact.deleteMany({ where: { tenantId: a.tenantId } });
  });
});
