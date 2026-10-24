/**
 * Revogação/atualização de sessão contra o banco real de teste: mudar papel,
 * espaços ou senha não pode deixar a sessão antiga com o acesso antigo.
 *
 * `revalidateSessionToken` é exatamente o que o callback `jwt` de `auth.ts`
 * chama a cada janela de conferência; `requireAdmin` e `getAllowedSpaceIds`
 * leem o token que ele devolve.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { updateUser } from "@backend/lib/usuarios/repository";
import type { UserScope } from "@backend/lib/usuarios/tenant-scope";
import { revalidateSessionToken } from "./session-claims";

const sfx = randomUUID().slice(0, 8);
const TENANT_A = `sess-a-${sfx}`;
const TENANT_B = `sess-b-${sfx}`;
const criados = { users: [] as string[], tenants: [] as string[] };

const scope: UserScope = {
  tenantId: TENANT_A,
  actorId: "ator-de-teste",
  master: true,
};

async function tenants() {
  for (const id of [TENANT_A, TENANT_B]) {
    await prisma.tenant.upsert({
      where: { id },
      update: {},
      create: { id, slug: id, name: id },
    });
    if (!criados.tenants.includes(id)) criados.tenants.push(id);
  }
}

async function usuario(data: {
  role: string;
  spaces?: string[];
  tenant?: string;
}) {
  await tenants();
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@sess.test`,
      password: "x",
      name: "Fixture Sessão",
      role: data.role,
      spaces: data.spaces ?? [],
      whatsappSpaces: data.spaces ?? [],
    },
  });
  criados.users.push(u.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: data.tenant ?? TENANT_A,
      userId: u.id,
      role: "member",
      active: true,
    },
  });
  return u;
}

/** Token como o login o gravou: papel/espaços congelados e `iat` de agora. */
const tokenDe = (
  u: { id: string; role: string; spaces: string[] },
  tenantId = TENANT_A,
) => ({
  id: u.id,
  role: u.role,
  spaces: u.spaces,
  whatsappSpaces: u.spaces,
  tenantId,
  iat: Math.floor(Date.now() / 1000),
  checkedAt: 0,
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

describe("revalidateSessionToken", () => {
  it("admin → colaborador: a sessão antiga deixa de ser admin", async () => {
    const u = await usuario({ role: "admin" });
    const token = tokenDe(u);
    await prisma.user.update({
      where: { id: u.id },
      data: { role: "colaborador", spaces: ["marketing"] },
    });

    const fresh = await revalidateSessionToken(token, Date.now());
    expect(fresh?.role).toBe("colaborador");
    expect(fresh?.spaces).toEqual(["marketing"]);
  });

  it("remove um espaço: a sessão antiga perde o acesso a ele", async () => {
    const u = await usuario({
      role: "colaborador",
      spaces: ["marketing", "solar"],
    });
    const token = tokenDe(u);
    await prisma.user.update({
      where: { id: u.id },
      data: { spaces: ["marketing"], whatsappSpaces: ["marketing"] },
    });

    const fresh = await revalidateSessionToken(token, Date.now());
    expect(fresh?.spaces).toEqual(["marketing"]);
    expect(fresh?.whatsappSpaces).toEqual(["marketing"]);
  });

  it("usuário desativado ou apagado: sessão descartada", async () => {
    const u = await usuario({ role: "colaborador" });
    await prisma.user.update({ where: { id: u.id }, data: { active: false } });
    expect(await revalidateSessionToken(tokenDe(u), Date.now())).toBeNull();

    const v = await usuario({ role: "colaborador" });
    const token = tokenDe(v);
    await prisma.user.delete({ where: { id: v.id } });
    expect(await revalidateSessionToken(token, Date.now())).toBeNull();
  });

  it("senha trocada pelo dono: o token emitido antes é descartado; o novo vale", async () => {
    const u = await usuario({ role: "colaborador" });
    const velho = { ...tokenDe(u), iat: Math.floor(Date.now() / 1000) - 60 };

    await updateUser(u.id, { password: "nova-senha-123" }, scope);

    expect(await revalidateSessionToken(velho, Date.now())).toBeNull();
    const novo = { ...tokenDe(u), iat: Math.floor(Date.now() / 1000) + 5 };
    expect(await revalidateSessionToken(novo, Date.now())).not.toBeNull();
  });

  it("mudar só o papel não derruba a sessão (só atualiza o acesso)", async () => {
    await usuario({ role: "admin" }); // outro admin: o último não pode ser rebaixado
    const u = await usuario({ role: "admin" });
    const token = tokenDe(u);
    await updateUser(u.id, { role: "colaborador", spaces: ["solar"] }, scope);

    const fresh = await revalidateSessionToken(token, Date.now());
    expect(fresh).not.toBeNull();
    expect(fresh?.role).toBe("colaborador");
    expect(fresh?.spaces).toEqual(["solar"]);
  });

  it("outro tenant: o tenant do token segue o vínculo ativo do banco, nunca o do token", async () => {
    const u = await usuario({ role: "colaborador", tenant: TENANT_B });
    const fresh = await revalidateSessionToken(
      tokenDe(u, TENANT_A),
      Date.now(),
    );
    expect(fresh?.tenantId).toBe(TENANT_B);
  });

  it("conta sem vínculo (legada) não ganha tenant que não tinha", async () => {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@sess.test`,
        password: "x",
        name: "Legado",
        role: "colaborador",
      },
    });
    criados.users.push(u.id);
    const fresh = await revalidateSessionToken(
      tokenDe(u, "leadforge"),
      Date.now(),
    );
    expect(fresh?.tenantId).toBe("leadforge");
  });
});
