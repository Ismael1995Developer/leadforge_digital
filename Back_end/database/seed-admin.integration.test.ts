/**
 * O admin inicial do seed — conta e vínculo, na MESMA transação.
 *
 * O defeito (auditoria E1b): o seed criava só a conta. Um ambiente novo nascia
 * com um admin que não pertencia a tenant nenhum, não era dono e não alcançava
 * Configurações. E a correção não pode cobrar caro: `owner` só onde ainda não há
 * dono, nunca por cima de quem já existe, e nada de restaurar vínculo revogado.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- Back_end/database/seed-admin.integration
 */

import { randomUUID } from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { seedAdmin } from "./seed-admin";

const sfx = randomUUID().slice(0, 8);
const TS = `seed-a-${sfx}`;
const SENHA = "senha-do-seed-9f3a";

const criados = { emails: [] as string[], tenants: [] as string[] };

async function tenant(id: string, active = true) {
  await prisma.tenant.create({ data: { id, slug: id, name: id, active } });
  criados.tenants.push(id);
}

function email() {
  const e = `${randomUUID()}@seed.test`;
  criados.emails.push(e);
  return e;
}

const vinculosDe = async (e: string) => {
  const u = await prisma.user.findUnique({ where: { email: e } });
  return u
    ? prisma.tenantMembership.findMany({ where: { userId: u.id } })
    : null;
};

beforeEach(async () => {
  await tenant(TS);
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { email: { in: criados.emails.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

describe("conta nova: nasce com vínculo, ou não nasce", () => {
  it("tenant SEM dono: o admin do seed entra como owner, ativo — e a conta é admin com a senha certa", async () => {
    const e = email();

    const r = await seedAdmin(prisma, {
      email: e,
      password: SENHA,
      tenantId: TS,
    });

    expect(r).toEqual({ created: true, email: e, membership: "owner" });
    const [v] = (await vinculosDe(e))!;
    expect(v).toMatchObject({ tenantId: TS, role: "owner", active: true });
    const u = await prisma.user.findUniqueOrThrow({ where: { email: e } });
    expect(u.role).toBe("admin");
    expect(await bcrypt.compare(SENHA, u.password ?? "")).toBe(true);
  });

  it("tenant que JÁ tem dono ativo: o admin do seed entra como member — nunca um segundo owner", async () => {
    await seedAdmin(prisma, { email: email(), password: SENHA, tenantId: TS });
    const segundo = email();

    const r = await seedAdmin(prisma, {
      email: segundo,
      password: SENHA,
      tenantId: TS,
    });

    expect(r).toMatchObject({ created: true, membership: "member" });
    expect((await vinculosDe(segundo))![0].role).toBe("member");
    expect(
      await prisma.tenantMembership.count({
        where: { tenantId: TS, role: "owner", active: true },
      }),
    ).toBe(1);
  });

  it("dono INATIVO não conta como dono: o tenant continua precisando de um", async () => {
    const primeiro = email();
    await seedAdmin(prisma, { email: primeiro, password: SENHA, tenantId: TS });
    await prisma.user.update({
      where: { email: primeiro },
      data: { active: false },
    });

    const r = await seedAdmin(prisma, {
      email: email(),
      password: SENHA,
      tenantId: TS,
    });

    expect(r).toMatchObject({ membership: "owner" });
  });
});

describe("conta que JÁ existe: só a senha muda", () => {
  it("legado (sem vínculo) segue legado — o seed não lhe atribui o tenant por suposição", async () => {
    const e = email();
    await prisma.user.create({
      data: { email: e, password: "antiga", name: "Legado", role: "admin" },
    });

    const r = await seedAdmin(prisma, {
      email: e,
      password: SENHA,
      tenantId: TS,
    });

    expect(r).toEqual({ created: false, email: e, membership: "unchanged" });
    expect(await vinculosDe(e)).toHaveLength(0);
    const u = await prisma.user.findUniqueOrThrow({ where: { email: e } });
    expect(await bcrypt.compare(SENHA, u.password ?? "")).toBe(true);
  });

  it("vínculo REVOGADO segue revogado — nada é restaurado nem promovido", async () => {
    const e = email();
    const u = await prisma.user.create({
      data: { email: e, password: "antiga", name: "Revogado", role: "admin" },
    });
    await prisma.tenantMembership.create({
      data: { tenantId: TS, userId: u.id, role: "member", active: false },
    });
    const antes = await vinculosDe(e);

    await seedAdmin(prisma, { email: e, password: SENHA, tenantId: TS });

    expect(await vinculosDe(e)).toEqual(antes);
  });

  it("dono existente não é rebaixado nem duplicado", async () => {
    const e = email();
    await seedAdmin(prisma, { email: e, password: SENHA, tenantId: TS });
    const antes = await vinculosDe(e);

    await seedAdmin(prisma, {
      email: e,
      password: "outra-senha-9f3a",
      tenantId: TS,
    });

    expect(await vinculosDe(e)).toEqual(antes);
  });
});

describe("falha: nada fica pela metade", () => {
  it("tenant inexistente: erro claro, e a conta NÃO é criada", async () => {
    const e = email();

    await expect(
      seedAdmin(prisma, {
        email: e,
        password: SENHA,
        tenantId: `nao-existe-${sfx}`,
      }),
    ).rejects.toThrow(/não existe ou está inativo/);

    expect(await prisma.user.findUnique({ where: { email: e } })).toBeNull();
  });

  it("tenant INATIVO: recusado, e a conta NÃO é criada", async () => {
    const inativo = `${TS}-off`;
    await tenant(inativo, false);
    const e = email();

    await expect(
      seedAdmin(prisma, { email: e, password: SENHA, tenantId: inativo }),
    ).rejects.toThrow(/não existe ou está inativo/);

    expect(await prisma.user.findUnique({ where: { email: e } })).toBeNull();
  });

  it("tenant em branco: recusado, e a conta NÃO é criada", async () => {
    const e = email();

    await expect(
      seedAdmin(prisma, { email: e, password: SENHA, tenantId: "" }),
    ).rejects.toThrow();

    expect(await prisma.user.findUnique({ where: { email: e } })).toBeNull();
  });
});

describe("seed.ts: o tenant vem do ponto único, não de um texto fixo", () => {
  const fonte = readFileSync(
    join(process.cwd(), "Back_end/database/seed.ts"),
    "utf8",
  );

  it("resolve o tenant por getDefaultTenantId() — DEFAULT_TENANT_ID em branco derruba o seed", () => {
    expect(fonte).toContain("getDefaultTenantId()");
    expect(fonte).not.toMatch(/["']leadforge["']/);
    expect(fonte).not.toContain("process.env.DEFAULT_TENANT_ID");
  });

  it("não cria a conta por upsert direto: passa por seedAdmin", () => {
    expect(fonte).toContain("seedAdmin(");
    expect(fonte).not.toContain("user.upsert");
  });
});
