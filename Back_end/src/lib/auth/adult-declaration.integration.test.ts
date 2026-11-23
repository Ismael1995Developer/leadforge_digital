/**
 * Feature-049.4 — completar a maioridade de conta antiga, contra o banco de
 * teste: declarar, repetir, data travada, menor bloqueado com aviso ao
 * titular, e a sessão perdendo a pendência.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { ADULT_DECLARATION_VERSION } from "@backend/lib/saas-signup/terms";
import { completeAdultDeclaration } from "./adult-declaration";
import { revalidateSessionToken } from "./session-claims";

const sfx = randomUUID().slice(0, 8);
const TENANT = `adult-${sfx}`;
const NOW = new Date("2026-11-23T15:00:00Z");
const criados = { users: [] as string[], tenants: [] as string[] };

async function tenant() {
  await prisma.tenant.upsert({
    where: { id: TENANT },
    update: {},
    create: { id: TENANT, slug: TENANT, name: TENANT },
  });
  if (!criados.tenants.includes(TENANT)) criados.tenants.push(TENANT);
}

async function pessoa(
  role: "owner" | "member",
  kind: "HUMAN" | "AI" = "HUMAN",
) {
  await tenant();
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@adult.test`,
      password: "x",
      name: role === "owner" ? "Titular" : "Pessoa Legada",
      role: "colaborador",
      kind,
    },
  });
  criados.users.push(u.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: u.id, role, active: true },
  });
  return u;
}

afterEach(async () => {
  const ids = criados.users.splice(0);
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

describe("completeAdultDeclaration", () => {
  it("adulto: grava data, momento e versão; repetir não muda nada", async () => {
    const u = await pessoa("member");
    expect(
      await completeAdultDeclaration({
        userId: u.id,
        birthDate: "1990-05-07",
        now: NOW,
      }),
    ).toEqual({ outcome: "declared" });
    const gravado = await prisma.user.findUniqueOrThrow({
      where: { id: u.id },
    });
    expect(gravado.birthDate?.toISOString()).toBe("1990-05-07T00:00:00.000Z");
    expect(gravado.adultDeclaredAt?.toISOString()).toBe(NOW.toISOString());
    expect(gravado.adultDeclarationVersion).toBe(ADULT_DECLARATION_VERSION);
    expect(
      await completeAdultDeclaration({
        userId: u.id,
        birthDate: "1991-01-01",
        now: new Date(NOW.getTime() + 1000),
      }),
    ).toEqual({ outcome: "already_declared" });
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(depois.birthDate?.toISOString()).toBe("1990-05-07T00:00:00.000Z");
  });

  it("data inválida ou futura não grava nada", async () => {
    const u = await pessoa("member");
    for (const birthDate of ["1990-02-30", "2999-01-01", 19900507]) {
      const r = await completeAdultDeclaration({
        userId: u.id,
        birthDate,
        now: NOW,
      });
      expect(r.outcome).toBe("invalid");
    }
    const gravado = await prisma.user.findUniqueOrThrow({
      where: { id: u.id },
    });
    expect(gravado.birthDate).toBeNull();
    expect(gravado.adultDeclaredAt).toBeNull();
    expect(gravado.active).toBe(true);
  });

  it("menor de 18: conta bloqueada, sessões revogadas, data travada e titular avisado uma vez", async () => {
    const titular = await pessoa("owner");
    const u = await pessoa("member");
    const r = await completeAdultDeclaration({
      userId: u.id,
      birthDate: "2015-01-01",
      now: NOW,
    });
    expect(r.outcome).toBe("blocked");
    const gravado = await prisma.user.findUniqueOrThrow({
      where: { id: u.id },
    });
    expect(gravado.active).toBe(false);
    expect(gravado.sessionsValidFrom?.toISOString()).toBe(NOW.toISOString());
    expect(gravado.adultDeclaredAt).toBeNull();
    expect(gravado.birthDate?.toISOString()).toBe("2015-01-01T00:00:00.000Z");

    const avisos = await prisma.notification.findMany({
      where: { userId: titular.id, type: "account.blocked_underage" },
    });
    expect(avisos).toHaveLength(1);
    expect(avisos[0].tenantId).toBe(TENANT);
    expect(avisos[0].message).not.toContain("2015");

    // Conta bloqueada não declara de novo com outra data.
    const outra = await completeAdultDeclaration({
      userId: u.id,
      birthDate: "1990-05-07",
      now: NOW,
    });
    expect(outra.outcome).toBe("invalid");
    expect(
      await prisma.notification.count({
        where: { userId: titular.id, type: "account.blocked_underage" },
      }),
    ).toBe(1);
  });

  it("data já registrada não é trocada pelo próprio usuário", async () => {
    const u = await pessoa("member");
    await prisma.user.update({
      where: { id: u.id },
      data: { birthDate: new Date("1980-03-03T00:00:00Z") },
    });
    const r = await completeAdultDeclaration({
      userId: u.id,
      birthDate: "1990-05-07",
      now: NOW,
    });
    expect(r.outcome).toBe("conflict");
    expect(
      (
        await completeAdultDeclaration({
          userId: u.id,
          birthDate: "1980-03-03",
          now: NOW,
        })
      ).outcome,
    ).toBe("declared");
  });

  it("conta de IA não declara (não entra pelo login)", async () => {
    const ia = await pessoa("member", "AI");
    const r = await completeAdultDeclaration({
      userId: ia.id,
      birthDate: "1990-05-07",
      now: NOW,
    });
    expect(r.outcome).toBe("invalid");
  });
});

describe("revalidateSessionToken × maioridade", () => {
  it("a pendência segue o banco: some depois de declarar", async () => {
    const u = await pessoa("member");
    const token = {
      id: u.id,
      role: u.role,
      spaces: [],
      whatsappSpaces: [],
      tenantId: TENANT,
      iat: Math.floor(Date.now() / 1000),
      checkedAt: 0,
      adultPending: false,
    };
    const antes = await revalidateSessionToken({ ...token }, Date.now());
    expect(antes?.adultPending).toBe(true);
    await completeAdultDeclaration({
      userId: u.id,
      birthDate: "1990-05-07",
      now: NOW,
    });
    const depois = await revalidateSessionToken({ ...token }, Date.now());
    expect(depois?.adultPending).toBe(false);
  });
});
