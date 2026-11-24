/**
 * Notificações do cliente (Feature-053.1) no banco real: emissão idempotente,
 * preferência por pessoa, crítica ignorando o opt-out, validade, estado por
 * pessoa e isolamento entre organizações (A × B).
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { notifyOrganization } from "./notify";
import {
  archive,
  countUnread,
  listNotifications,
  listPreferences,
  markAllRead,
  markRead,
  setPreference,
} from "./repository";

const RUN = `cn${Date.now()}`;
const orgIds: string[] = [];
const ME = "lf:user-a";
const OTHER = "lf:user-b";
const q = { archived: false, limit: 30 } as const;

async function org() {
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${RUN}` },
  });
  orgIds.push(o.id);
  return o.id;
}

let seq = 0;
function emit(
  organizationId: string,
  over: Partial<Parameters<typeof notifyOrganization>[1]> = {},
) {
  seq += 1;
  return notifyOrganization(prisma, {
    organizationId,
    productKey: "leadforge_flow",
    category: "UPDATES",
    title: `Aviso ${seq}`,
    body: "Corpo",
    dedupKey: `${RUN}:${seq}`,
    ...over,
  });
}

afterAll(async () => {
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
});

describe("notificações do cliente (053.1)", () => {
  it("repetir a emissão com a mesma chave não duplica", async () => {
    const a = await org();
    const k = `${RUN}:fixa:${a}`;
    const r1 = await emit(a, { dedupKey: k });
    const r2 = await emit(a, { dedupKey: k });
    expect(r1.kind).toBe("created");
    expect(r2.kind).toBe("duplicate");
    expect(
      await prisma.saasClientNotification.count({ where: { dedupKey: k } }),
    ).toBe(1);
  });

  it("entrada inválida nunca grava nem lança", async () => {
    const a = await org();
    const r = await emit(a, { href: "https://evil.test" });
    expect(r.kind).toBe("invalid");
    expect(
      await prisma.saasClientNotification.count({
        where: { organizationId: a },
      }),
    ).toBe(0);
  });

  it("A × B: nada vaza e o id de outra organização é 404", async () => {
    const a = await org();
    const b = await org();
    const na = await emit(a);
    await emit(b);
    expect(await listNotifications(prisma, a, ME, q)).toHaveLength(1);
    expect(await countUnread(prisma, b, ME)).toBe(1);
    const id = na.kind === "created" ? na.id : "";
    await expect(markRead(prisma, b, ME, id)).rejects.toThrow();
    await expect(archive(prisma, b, ME, id)).rejects.toThrow();
    expect(
      await prisma.saasClientNotificationState.count({
        where: { notificationId: id },
      }),
    ).toBe(0);
  });

  it("lida e arquivada são da PESSOA, não da organização", async () => {
    const a = await org();
    const n = await emit(a);
    const id = n.kind === "created" ? n.id : "";
    await markRead(prisma, a, ME, id);
    expect(await countUnread(prisma, a, ME)).toBe(0);
    expect(await countUnread(prisma, a, OTHER)).toBe(1);
    await archive(prisma, a, OTHER, id);
    expect(await listNotifications(prisma, a, OTHER, q)).toHaveLength(0);
    expect(
      await listNotifications(prisma, a, OTHER, { ...q, archived: true }),
    ).toHaveLength(1);
    expect(await listNotifications(prisma, a, ME, q)).toHaveLength(1);
  });

  it("ler todas marca só as pendentes da pessoa e é idempotente", async () => {
    const a = await org();
    await emit(a);
    await emit(a);
    expect(await markAllRead(prisma, a, ME)).toBe(2);
    expect(await markAllRead(prisma, a, ME)).toBe(0);
    expect(await countUnread(prisma, a, ME)).toBe(0);
    expect(await countUnread(prisma, a, OTHER)).toBe(2);
  });

  it("agendada ainda não aparece e vencida some", async () => {
    const a = await org();
    const now = new Date("2026-12-10T12:00:00Z");
    await emit(a, { startsAt: new Date("2026-12-11T00:00:00Z") });
    await emit(a, {
      startsAt: new Date("2026-12-01T00:00:00Z"),
      expiresAt: new Date("2026-12-09T00:00:00Z"),
    });
    await emit(a, {
      startsAt: new Date("2026-12-01T00:00:00Z"),
      expiresAt: new Date("2026-12-20T00:00:00Z"),
    });
    expect(await listNotifications(prisma, a, ME, q, now)).toHaveLength(1);
    expect(await countUnread(prisma, a, ME, now)).toBe(1);
  });

  it("preferência: desligar categoria some da lista e do contador, exceto crítica e obrigatórias", async () => {
    const a = await org();
    await emit(a, { category: "UPDATES" });
    await emit(a, { category: "UPDATES", critical: true });
    await emit(a, { category: "FINANCIAL" });
    await emit(a, { category: "PROMOTIONS" });
    // Promoções é opt-in: não chega por padrão.
    expect(await countUnread(prisma, a, ME)).toBe(3);
    await setPreference(prisma, a, ME, { category: "UPDATES", enabled: false });
    await setPreference(prisma, a, ME, {
      category: "FINANCIAL",
      enabled: false,
    });
    const lista = await listNotifications(prisma, a, ME, q);
    expect(lista.map((n) => [n.category, n.critical]).sort()).toEqual([
      ["FINANCIAL", false],
      ["UPDATES", true],
    ]);
    // A preferência é da pessoa.
    expect(await countUnread(prisma, a, OTHER)).toBe(3);
    await setPreference(prisma, a, ME, {
      category: "PROMOTIONS",
      enabled: true,
    });
    expect(await countUnread(prisma, a, ME)).toBe(3);
  });

  it("filtra por categoria e lista as preferências com as obrigatórias travadas", async () => {
    const a = await org();
    await emit(a, { category: "SUPPORT" });
    await emit(a, { category: "UPDATES" });
    const so = await listNotifications(prisma, a, ME, {
      ...q,
      category: "SUPPORT",
    });
    expect(so.map((n) => n.category)).toEqual(["SUPPORT"]);
    const prefs = await listPreferences(prisma, a, ME);
    expect(prefs.find((p) => p.category === "SYSTEM")).toMatchObject({
      locked: true,
      enabled: true,
    });
    expect(prefs.find((p) => p.category === "PROMOTIONS")).toMatchObject({
      locked: false,
      enabled: false,
    });
  });
});
