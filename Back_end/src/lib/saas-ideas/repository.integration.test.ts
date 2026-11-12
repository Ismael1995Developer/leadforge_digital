/**
 * Ideias e votos (Feature-021.5): pendente só o autor vê; voto idempotente;
 * lançada vira UMA novidade; limite diário de sugestões.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  createIdea,
  listAdminIdeas,
  listFlowIdeas,
  moderateIdea,
  setVote,
} from "./repository";

const RUN = `id${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];

async function org() {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId },
  });
  orgIds.push(o.id);
  return o.id;
}

afterAll(async () => {
  const ideas = await prisma.saasFeatureIdea.findMany({
    where: { organizationId: { in: orgIds } },
    select: { announcementId: true },
  });
  await prisma.saasFeatureIdea.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasAnnouncement.deleteMany({
    where: {
      id: {
        in: ideas.map((i) => i.announcementId).filter(Boolean) as string[],
      },
    },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("ideias e votos (021.5)", () => {
  it("pendente só o autor vê; aprovada todos veem; voto idempotente", async () => {
    const a = await org();
    const b = await org();
    const { id } = await createIdea(prisma, {
      organizationId: a,
      userId: "user-a",
      data: { title: `Ideia ${RUN}`, description: "faria diferença" },
    });
    const veA = await listFlowIdeas(prisma, {
      organizationId: a,
      userId: "user-a",
    });
    const veB = await listFlowIdeas(prisma, {
      organizationId: b,
      userId: "user-b",
    });
    expect(veA.some((i) => i.id === id && i.mine)).toBe(true);
    expect(veB.some((i) => i.id === id)).toBe(false);
    // Não vota em ideia pendente (ninguém além do autor a enxerga).
    await expect(
      setVote(prisma, { ideaId: id, userId: "user-b", voted: true }),
    ).rejects.toThrow();

    await moderateIdea(prisma, "master", id, "OPEN");
    expect(
      (
        await listFlowIdeas(prisma, { organizationId: b, userId: "user-b" })
      ).some((i) => i.id === id && !i.mine),
    ).toBe(true);

    const v1 = await setVote(prisma, {
      ideaId: id,
      userId: "user-b",
      voted: true,
    });
    const v2 = await setVote(prisma, {
      ideaId: id,
      userId: "user-b",
      voted: true,
    });
    expect(v1.votes).toBe(1);
    expect(v2.votes).toBe(1);
    const concorrente = await Promise.all([
      setVote(prisma, { ideaId: id, userId: "user-c", voted: true }),
      setVote(prisma, { ideaId: id, userId: "user-c", voted: true }),
    ]);
    expect(concorrente.map((r) => r.voted)).toEqual([true, true]);
    expect(
      (await setVote(prisma, { ideaId: id, userId: "user-b", voted: false }))
        .votes,
    ).toBe(1);
  });

  it("lançada publica uma novidade só, mesmo moderando duas vezes; recusada não recebe voto", async () => {
    const a = await org();
    const { id } = await createIdea(prisma, {
      organizationId: a,
      userId: "user-a",
      data: { title: `Lançar ${RUN}`, description: "texto" },
    });
    await moderateIdea(prisma, "master", id, "LAUNCHED");
    await moderateIdea(prisma, "master", id, "LAUNCHED");
    const idea = await prisma.saasFeatureIdea.findUniqueOrThrow({
      where: { id },
    });
    expect(idea.announcementId).not.toBeNull();
    const news = await prisma.saasAnnouncement.count({
      where: { title: `Novo: Lançar ${RUN}` },
    });
    expect(news).toBe(1);
    await expect(
      setVote(prisma, { ideaId: id, userId: "u", voted: true }),
    ).rejects.toThrow();

    const { id: id2 } = await createIdea(prisma, {
      organizationId: a,
      userId: "user-a",
      data: { title: `Recusar ${RUN}`, description: "x" },
    });
    await moderateIdea(prisma, "master", id2, "DECLINED");
    expect(
      (await listAdminIdeas(prisma)).find((i) => i.id === id2)?.status,
    ).toBe("DECLINED");
  });

  it("limite de 5 sugestões por pessoa em 24 h", async () => {
    const a = await org();
    for (let n = 0; n < 5; n++) {
      await createIdea(prisma, {
        organizationId: a,
        userId: "user-lim",
        data: { title: `L${n} ${RUN}`, description: "x" },
      });
    }
    await expect(
      createIdea(prisma, {
        organizationId: a,
        userId: "user-lim",
        data: { title: `L6 ${RUN}`, description: "x" },
      }),
    ).rejects.toThrow();
  });
});
