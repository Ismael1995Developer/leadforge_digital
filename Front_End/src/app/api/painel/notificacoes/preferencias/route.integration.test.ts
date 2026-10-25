/**
 * Rota de preferências — Postgres de teste real; sessão e prova de tenant
 * dubladas (o que importa aqui é QUEM e QUAL tenant a rota usa).
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/auth-guard", () => ({ requireSessionAuth: vi.fn() }));
vi.mock("@backend/lib/notificacoes/tenant", () => ({
  resolveNotificationTenantId: vi.fn(),
}));

import { NextRequest } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { UnauthorizedError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";
import { GET, PUT } from "./route";

const sfx = randomUUID().slice(0, 8);
const T1 = `prefroute-a-${sfx}`;
const T2 = `prefroute-b-${sfx}`;
const users: string[] = [];

async function usuario() {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@route.test`,
      password: "x",
      name: "Fixture Rota",
      role: "colaborador",
    },
  });
  users.push(u.id);
  return u.id;
}

const como = (userId: string, tenantId: string) => {
  vi.mocked(requireSessionAuth).mockResolvedValue({ id: userId } as never);
  vi.mocked(resolveNotificationTenantId).mockResolvedValue(tenantId);
};

const put = (body: unknown) =>
  PUT(
    new NextRequest("http://localhost/api/painel/notificacoes/preferencias", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  );

beforeEach(async () => {
  requireTestDatabaseUrl();
  vi.mocked(requireSessionAuth).mockReset();
  vi.mocked(resolveNotificationTenantId).mockReset();
  for (const id of [T1, T2]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
  }
});

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  await prisma.tenant.deleteMany({ where: { id: { in: [T1, T2] } } });
});

describe("/api/painel/notificacoes/preferencias", () => {
  it("sem sessão: 401", async () => {
    vi.mocked(requireSessionAuth).mockRejectedValue(new UnauthorizedError());
    expect((await GET()).status).toBe(401);
    expect((await put({ type: "task.overdue", enabled: false })).status).toBe(
      401,
    );
  });

  it("GET devolve só as categorias existentes, com os defaults", async () => {
    const u = await usuario();
    como(u, T1);
    const body = await (await GET()).json();
    expect(body.preferences.map((p: { key: string }) => p.key)).toEqual([
      "task.activity_missing",
      "task.overdue",
      "weekly_target",
      "ticket",
    ]);
    expect(
      body.preferences.find(
        (p: { key: string }) => p.key === "task.activity_missing",
      ).enabled,
    ).toBe(false);
  });

  it("PUT grava para o usuário DA SESSÃO e no tenant DELA", async () => {
    const eu = await usuario();
    const outro = await usuario();
    como(eu, T1);
    const res = await put({ type: "task.activity_missing", enabled: true });
    expect(res.status).toBe(200);

    const rows = await prisma.userNotificationPreference.findMany({
      where: { userId: { in: [eu, outro] } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: eu,
      tenantId: T1,
      type: "task.activity_missing",
      enabled: true,
    });
  });

  it("não há como escolher o usuário nem o tenant: userId/tenantId no corpo são recusados", async () => {
    const eu = await usuario();
    const vitima = await usuario();
    como(eu, T1);
    for (const extra of [{ userId: vitima }, { tenantId: T2 }]) {
      const res = await put({ type: "task.overdue", enabled: false, ...extra });
      expect(res.status).toBe(400);
    }
    expect(await prisma.userNotificationPreference.count()).toBe(0);
  });

  it("tipo inválido, system.critical, enabled não booleano e corpo vazio: 400", async () => {
    const eu = await usuario();
    como(eu, T1);
    for (const body of [
      { type: "inventado", enabled: true },
      { type: "system.critical", enabled: false },
      { type: "task.overdue", enabled: "nao" },
      { type: "task.overdue" },
      null,
    ]) {
      expect((await put(body)).status).toBe(400);
    }
  });

  it("outro tenant: a preferência do tenant A não aparece no B", async () => {
    const u = await usuario();
    como(u, T1);
    await put({ type: "task.overdue", enabled: false });

    como(u, T2);
    const body = await (await GET()).json();
    expect(
      body.preferences.find((p: { key: string }) => p.key === "task.overdue")
        .enabled,
    ).toBe(true);
  });
});
