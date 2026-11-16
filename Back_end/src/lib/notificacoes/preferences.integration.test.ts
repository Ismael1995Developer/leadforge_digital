/**
 * Preferências do sino por usuário (FIX.11) — Postgres de teste real.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { alertOnCritical } from "@backend/lib/observability/critical-alert";
import {
  NOTIFICATION_CATEGORIES,
  categoryOfNotificationType,
  filterUsersWithNotificationEnabled,
  isNotificationEnabled,
  listNotificationPreferences,
  loadNotificationPreferences,
  setNotificationPreference,
} from "./preferences";

const sfx = randomUUID().slice(0, 8);
const T1 = `pref-a-${sfx}`;
const T2 = `pref-b-${sfx}`;
const users: string[] = [];
const tenants: string[] = [];

async function usuario() {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@pref.test`,
      password: "x",
      name: "Fixture Preferências",
      role: "colaborador",
    },
  });
  users.push(u.id);
  return u.id;
}

beforeEach(async () => {
  requireTestDatabaseUrl();
  for (const id of [T1, T2]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
    tenants.push(id);
  }
});

afterEach(async () => {
  await prisma.notification.deleteMany({
    where: { tenantId: { in: [T1, T2] } },
  });
  await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants.splice(0) } } });
});

describe("defaults", () => {
  it("sem override: ausência OFF; atrasadas, metas e chamados ON", async () => {
    const u = await usuario();
    const itens = await listNotificationPreferences(T1, u);
    expect(Object.fromEntries(itens.map((i) => [i.key, i.enabled]))).toEqual({
      "task.activity_missing": false,
      "task.overdue": true,
      weekly_target: true,
      ticket: true,
      // Feature-035: Pix pendente é o aviso mais barulhento — desligado.
      "saas.pix_pending": false,
      saas: true,
    });
    expect(await isNotificationEnabled(T1, u, "task.activity_missing")).toBe(
      false,
    );
    expect(await isNotificationEnabled(T1, u, "task.overdue")).toBe(true);
  });

  it("a tela só lista categorias que existem (sem CRITICAL)", async () => {
    const u = await usuario();
    const itens = await listNotificationPreferences(T1, u);
    expect(itens.map((i) => i.key)).toEqual(
      NOTIFICATION_CATEGORIES.map((c) => c.key),
    );
    expect(itens.map((i) => i.key)).not.toContain("system.critical");
  });
});

describe("alterar", () => {
  it("ativa a ausência, desativa de novo e volta ao default", async () => {
    const u = await usuario();
    await setNotificationPreference(T1, u, "task.activity_missing", true);
    expect(await isNotificationEnabled(T1, u, "task.activity_missing")).toBe(
      true,
    );
    await setNotificationPreference(T1, u, "task.activity_missing", false);
    expect(await isNotificationEnabled(T1, u, "task.activity_missing")).toBe(
      false,
    );
    // Idempotente: repetir não cria 2ª linha.
    await setNotificationPreference(T1, u, "task.activity_missing", false);
    expect(
      await prisma.userNotificationPreference.count({ where: { userId: u } }),
    ).toBe(1);
  });

  it("desligar 'atrasadas' vale só para quem desligou", async () => {
    const a = await usuario();
    const b = await usuario();
    await setNotificationPreference(T1, a, "task.overdue", false);
    expect(await isNotificationEnabled(T1, a, "task.overdue")).toBe(false);
    expect(await isNotificationEnabled(T1, b, "task.overdue")).toBe(true);
  });

  it("outro tenant não herda a preferência", async () => {
    const u = await usuario();
    await setNotificationPreference(T1, u, "task.overdue", false);
    expect(await isNotificationEnabled(T1, u, "task.overdue")).toBe(false);
    expect(await isNotificationEnabled(T2, u, "task.overdue")).toBe(true);
  });

  it("tipo desconhecido e system.critical são recusados", async () => {
    const u = await usuario();
    await expect(
      setNotificationPreference(T1, u, "inventado", true),
    ).rejects.toThrow(/desconhecido/);
    await expect(
      setNotificationPreference(T1, u, "system.critical", false),
    ).rejects.toThrow(/desconhecido/);
    expect(
      await prisma.userNotificationPreference.count({ where: { userId: u } }),
    ).toBe(0);
  });
});

describe("lote", () => {
  it("resolve vários usuários de uma vez, aplicando defaults e overrides", async () => {
    const a = await usuario();
    const b = await usuario();
    const c = await usuario();
    await setNotificationPreference(T1, a, "task.activity_missing", true);
    await setNotificationPreference(T1, b, "task.overdue", false);

    const prefs = await loadNotificationPreferences(T1, [a, b, c, a]);
    // `a` repetido não duplica; todos aparecem, com defaults e overrides.
    expect([...prefs.keys()].sort()).toEqual([a, b, c].sort());
    expect(prefs.get(a)?.get("task.activity_missing")).toBe(true);
    expect(prefs.get(b)?.get("task.overdue")).toBe(false);
    expect(prefs.get(c)?.get("task.activity_missing")).toBe(false);
    expect(prefs.get(c)?.get("task.overdue")).toBe(true);
  });

  it("filterUsersWithNotificationEnabled devolve só quem quer receber", async () => {
    const a = await usuario();
    const b = await usuario();
    await setNotificationPreference(T1, b, "ticket", false);
    expect(
      (await filterUsersWithNotificationEnabled(T1, [a, b], "ticket")).sort(),
    ).toEqual([a]);
  });
});

describe("categorias × tipos reais", () => {
  it.each([
    ["task.activity_missing", "task.activity_missing"],
    ["task.overdue", "task.overdue"],
    ["weekly_target.below_pace", "weekly_target"],
    // Feature-035: o tipo exato (Pix pendente) ganha do prefixo `saas.`
    ["saas.pix_pending", "saas.pix_pending"],
    ["saas.subscription_paid", "saas"],
    ["saas.churn_risk", "saas"],
    ["weekly_target.completed", "weekly_target"],
    ["ticket.sla_breached", "ticket"],
    ["ticket.created", "ticket"],
  ])("%s → %s", (type, categoria) => {
    expect(categoryOfNotificationType(type)).toBe(categoria);
  });

  it("system.critical e tipos desconhecidos não têm categoria", () => {
    expect(categoryOfNotificationType("system.critical")).toBeNull();
    expect(categoryOfNotificationType("qualquer.coisa")).toBeNull();
  });
});

describe("CRITICAL continua independente", () => {
  it("nenhuma preferência desligada impede o alerta obrigatório do dono", async () => {
    const dono = await usuario();
    await prisma.tenantMembership.create({
      data: { tenantId: T1, userId: dono, role: "owner", active: true },
    });
    for (const c of NOTIFICATION_CATEGORIES) {
      await prisma.userNotificationPreference.create({
        data: { tenantId: T1, userId: dono, type: c.key, enabled: false },
      });
    }

    await alertOnCritical(
      { scope: "pagamentos", action: "x", tenantId: T1, requestId: "r1" },
      Date.now(),
    );

    const avisos = await prisma.notification.findMany({
      where: { tenantId: T1, userId: dono, type: "system.critical" },
    });
    expect(avisos).toHaveLength(1);
  });
});
