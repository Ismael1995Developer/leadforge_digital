/**
 * Resumo das notificações para o Master (Feature-053.4): conta por categoria
 * nos últimos 30 dias e não expõe conteúdo.
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { notifyOrganization } from "./notify";
import { markRead, archive } from "./repository";
import { notificationSummary } from "./summary";

const RUN = `sm${Date.now()}`;
const orgIds: string[] = [];

afterAll(async () => {
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
});

describe("resumo das notificações (053.4)", () => {
  it("conta emitidas, leituras e arquivadas por categoria, sem conteúdo", async () => {
    const o = await prisma.saasOrganization.create({
      data: { name: `org ${RUN}` },
    });
    orgIds.push(o.id);
    const before = await notificationSummary(prisma);
    const base = before.categories.find((c) => c.category === "SUPPORT")!;

    const mk = async (n: number) => {
      const r = await notifyOrganization(prisma, {
        organizationId: o.id,
        productKey: "leadforge_flow",
        category: "SUPPORT",
        title: `Aviso ${n}`,
        body: "Segredo do corpo",
        dedupKey: `${RUN}:${n}`,
      });
      return r.kind === "created" ? r.id : "";
    };
    const a = await mk(1);
    await mk(2);
    await markRead(prisma, o.id, "lf:u1", a);
    await archive(prisma, o.id, "lf:u2", a);

    const after = await notificationSummary(prisma);
    const c = after.categories.find((x) => x.category === "SUPPORT")!;
    expect(c.emitted - base.emitted).toBe(2);
    expect(c.reads - base.reads).toBe(2); // arquivar também marca como lida
    expect(c.archived - base.archived).toBe(1);
    expect(after.days).toBe(30);
    expect(JSON.stringify(after)).not.toContain("Segredo do corpo");
    expect(after.categories).toHaveLength(7);
  });
});
