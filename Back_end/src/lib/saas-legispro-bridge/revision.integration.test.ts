/**
 * A5.6 — numeração da revisão (`syncedAt`) contra Postgres descartável.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-legispro-bridge/revision.integration.test.ts --maxWorkers=1
 *
 * Cobre: primeira revisão, reenvio do mesmo estado (mesma revisão), mudança de
 * estado (revisão estritamente maior mesmo com relógio igual ou atrasado) e a
 * trava por organização: dois cálculos simultâneos nunca se intercalam, então
 * quem lê o estado mais novo recebe a revisão mais nova.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { insertOrganization } from "../saas-catalog/repository";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { prismaRevisionStore } from "./revision";

requireTestDatabaseUrl();

const RUN = `a56-rev-${Date.now()}`;
const T0 = new Date("2032-01-01T00:00:00.000Z");
const ids: string[] = [];

async function org(suffix: string): Promise<string> {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  ids.push(row.id);
  return row.id;
}

const store = prismaRevisionStore(prisma);
const pass = (hash: string) => async () => ({ hash, value: hash });

describe("A5.6 — revisão do estado comercial (banco)", () => {
  beforeAll(() => {
    ids.length = 0;
  });
  afterAll(async () => {
    await prisma.saasLegisproSyncRevision.deleteMany({
      where: { organizationId: { in: ids } },
    });
    await prisma.saasOrganization.deleteMany({ where: { id: { in: ids } } });
  });

  it("primeira revisão = instante do cálculo; reenviar o MESMO estado reaproveita a revisão", async () => {
    const id = await org("reenvio");
    const first = await store.withRevision(id, () => T0, pass("estado-a"));
    expect(first.revisionAt).toEqual(T0);
    const later = new Date(T0.getTime() + 3_600_000);
    const resend = await store.withRevision(id, () => later, pass("estado-a"));
    // Reenvio horas depois: não vira "novidade".
    expect(resend.revisionAt).toEqual(T0);
  });

  it("estado novo recebe revisão estritamente maior, mesmo com relógio igual ou atrasado", async () => {
    const id = await org("avanco");
    const a = await store.withRevision(id, () => T0, pass("a"));
    const b = await store.withRevision(id, () => T0, pass("b"));
    expect(b.revisionAt.getTime()).toBeGreaterThan(a.revisionAt.getTime());
    const behind = new Date(T0.getTime() - 60_000);
    const c = await store.withRevision(id, () => behind, pass("c"));
    expect(c.revisionAt.getTime()).toBeGreaterThan(b.revisionAt.getTime());
  });

  it("voltar a um estado antigo é uma NOVA revisão (não reaproveita a velha)", async () => {
    const id = await org("volta");
    const a1 = await store.withRevision(id, () => T0, pass("a"));
    await store.withRevision(
      id,
      () => new Date(T0.getTime() + 1000),
      pass("b"),
    );
    const a2 = await store.withRevision(
      id,
      () => new Date(T0.getTime() + 2000),
      pass("a"),
    );
    expect(a2.revisionAt.getTime()).toBeGreaterThan(a1.revisionAt.getTime());
  });

  it("dois cálculos simultâneos se serializam: o que lê DEPOIS recebe a revisão maior", async () => {
    const id = await org("corrida");
    const order: string[] = [];
    // O estado "lido" muda no meio: o 1º cálculo demora e lê o estado antigo; o
    // 2º só começa depois (trava) e lê o novo. Relógio do 2º é ANTERIOR.
    let current = "antigo";
    const slow = store.withRevision(
      id,
      () => new Date(T0.getTime() + 5_000),
      async () => {
        const seen = current;
        await new Promise((r) => setTimeout(r, 300));
        order.push(`lido:${seen}`);
        return { hash: seen, value: seen };
      },
    );
    await new Promise((r) => setTimeout(r, 50));
    current = "novo";
    const fast = store.withRevision(
      id,
      () => T0,
      async () => {
        order.push(`lido:${current}`);
        return { hash: current, value: current };
      },
    );
    const [a, b] = await Promise.all([slow, fast]);
    expect(order).toEqual(["lido:antigo", "lido:novo"]);
    expect(a.value).toBe("antigo");
    expect(b.value).toBe("novo");
    // Mesmo com o relógio do 2º mais velho, a revisão do estado novo é maior.
    expect(b.revisionAt.getTime()).toBeGreaterThan(a.revisionAt.getTime());
  });

  it("o relógio é lido DENTRO da trava: quem esperou calcula com a hora da leitura", async () => {
    const id = await org("relogio");
    let clockNow = T0;
    const seen: Date[] = [];
    const compute = (wait: number) => async (_tx: unknown, now: Date) => {
      seen.push(now);
      await new Promise((r) => setTimeout(r, wait));
      return { hash: now.toISOString(), value: null };
    };
    const first = store.withRevision(id, () => clockNow, compute(300));
    await new Promise((r) => setTimeout(r, 100));
    const second = store.withRevision(id, () => clockNow, compute(0));
    await new Promise((r) => setTimeout(r, 50));
    clockNow = new Date(T0.getTime() + 60_000);
    await Promise.all([first, second]);
    expect(seen).toEqual([T0, clockNow]);
  });

  it("organizações diferentes não se bloqueiam nem compartilham revisão", async () => {
    const [x, y] = await Promise.all([org("x"), org("y")]);
    const [rx, ry] = await Promise.all([
      store.withRevision(x, () => T0, pass("s")),
      store.withRevision(y, () => T0, pass("s")),
    ]);
    expect(rx.revisionAt).toEqual(T0);
    expect(ry.revisionAt).toEqual(T0);
  });
});
