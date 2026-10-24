/**
 * Gestão de usuários no REPOSITÓRIO — Postgres real, sem mock de Prisma.
 *
 * Complementa `painel/usuarios/seguranca.integration.test.ts` (que passa pelas
 * rotas) com o que só se prova aqui: as provas dentro da transação e a
 * concorrência do "último administrador".
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- usuarios/repository.seguranca.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `usuarios/repository` importa `spaces/server`, que importa `@/auth`. Sem o
// mock o Vitest não resolve `next/server` a partir do next-auth (limitação do
// runner; nada aqui usa sessão).
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { deleteUser, listUsers, updateUser } from "./repository";
import {
  assertCanManage,
  loadTenantMember,
  type UserScope,
} from "./tenant-scope";

const sfx = randomUUID().slice(0, 8);
const TD = `rep-d-${sfx}`;
const TE = `rep-e-${sfx}`;
const PADRAO = getDefaultTenantId();

const criados = { users: [] as string[], tenants: [] as string[] };

async function usuario(
  opts: {
    role?: string;
    master?: boolean;
    kind?: "HUMAN" | "AI";
    tenants?: [string, "owner" | "member", boolean?][];
  } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@rep.test`,
      password: "x",
      name: "Fixture Repositório",
      role: opts.role ?? "colaborador",
      kind: opts.kind ?? "HUMAN",
      isMasterAdmin: opts.master ?? false,
    },
  });
  criados.users.push(u.id);
  for (const [tenantId, role, active] of opts.tenants ?? []) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role, active: active ?? true },
    });
  }
  return u;
}

const scopeDe = (tenantId: string, master = true): UserScope => ({
  tenantId,
  actorId: "ator-de-teste",
  master,
});

beforeEach(async () => {
  for (const id of [TD, TE]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
    criados.tenants.push(id);
  }
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

describe("último administrador — concorrência", () => {
  // A corrida não é determinística: repetida, sem o lock por tenant ao menos uma
  // rodada deixa passar os dois pedidos (cada um contava "ainda sobra o outro").
  const RODADAS = 8;

  it("apagar os DOIS últimos admins ao mesmo tempo: exatamente um passa, em todas as rodadas", async () => {
    for (let i = 0; i < RODADAS; i++) {
      const tenantId = `${TD}-${i}`;
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, name: tenantId },
      });
      criados.tenants.push(tenantId);
      const x = await usuario({
        role: "admin",
        tenants: [[tenantId, "member"]],
      });
      const y = await usuario({
        role: "admin",
        tenants: [[tenantId, "member"]],
      });
      const scope = scopeDe(tenantId);

      const r = await Promise.allSettled([
        deleteUser(x.id, scope),
        deleteUser(y.id, scope),
      ]);

      expect(
        r.filter((v) => v.status === "fulfilled"),
        `rodada ${i}`,
      ).toHaveLength(1);
      const recusado = r.find(
        (v) => v.status === "rejected",
      ) as PromiseRejectedResult;
      expect(recusado.reason).toBeInstanceOf(ForbiddenError);
      expect(
        await prisma.user.count({ where: { id: { in: [x.id, y.id] } } }),
        `rodada ${i}`,
      ).toBe(1);
    }
  });

  it("desligar os DOIS últimos admins ao mesmo tempo: exatamente um passa", async () => {
    for (let i = 0; i < RODADAS; i++) {
      const tenantId = `${TE}-${i}`;
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, name: tenantId },
      });
      criados.tenants.push(tenantId);
      const x = await usuario({
        role: "admin",
        tenants: [[tenantId, "member"]],
      });
      const y = await usuario({
        role: "admin",
        tenants: [[tenantId, "member"]],
      });
      const scope = scopeDe(tenantId);

      const r = await Promise.allSettled([
        updateUser(x.id, { active: false }, scope),
        updateUser(y.id, { active: false }, scope),
      ]);

      expect(
        r.filter((v) => v.status === "fulfilled"),
        `rodada ${i}`,
      ).toHaveLength(1);
      expect(
        await prisma.user.count({
          where: { id: { in: [x.id, y.id] }, active: true },
        }),
        `rodada ${i}`,
      ).toBe(1);
    }
  });
});

describe("loadTenantMember — quem é alvo", () => {
  it("membro ativo do tenant: devolve a conta e os tenants ativos dela", async () => {
    const u = await usuario({
      tenants: [
        [TD, "member"],
        [TE, "member"],
      ],
    });

    const r = await loadTenantMember({ tenantId: TD }, u.id);

    expect(r.user.id).toBe(u.id);
    expect(r.activeTenantIds.sort()).toEqual([TD, TE].sort());
  });

  it.each([
    [
      "vínculo revogado neste tenant",
      () => usuario({ tenants: [[TD, "member", false]] }),
    ],
    ["membro só de outro tenant", () => usuario({ tenants: [[TE, "member"]] })],
    ["legado em tenant que NÃO é o padrão", () => usuario({})],
  ])("%s → 404", async (_nome, criar) => {
    const u = await criar();

    await expect(
      loadTenantMember({ tenantId: TD }, u.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("id que não existe → 404", async () => {
    await expect(
      loadTenantMember({ tenantId: TD }, `nao-existe-${sfx}`),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("legado no tenant padrão: 403 por padrão, e devolvido só para leitura explícita", async () => {
    const legado = await usuario({});

    await expect(
      loadTenantMember({ tenantId: PADRAO }, legado.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const lido = await loadTenantMember(
      { tenantId: PADRAO },
      legado.id,
      undefined,
      "read",
    );
    expect(lido.activeTenantIds).toEqual([]);
  });

  it("quem teve o vínculo revogado NÃO é legado, nem no tenant padrão", async () => {
    // Tem linha de vínculo (revogada): a titularidade foi retirada de propósito.
    const revogado = await usuario({ tenants: [[PADRAO, "member", false]] });

    await expect(
      loadTenantMember({ tenantId: PADRAO }, revogado.id, undefined, "read"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("assertCanManage — quem pode escrever", () => {
  const alvoDe = async (over: Parameters<typeof usuario>[0], tenantId = TD) =>
    loadTenantMember({ tenantId }, (await usuario(over)).id);

  it("dono: conta exclusiva do tenant passa", async () => {
    const t = await alvoDe({ tenants: [[TD, "member"]] });

    expect(() =>
      assertCanManage({ tenantId: TD, master: false }, t),
    ).not.toThrow();
  });

  it("dono: conta compartilhada com outro tenant → 403", async () => {
    const t = await alvoDe({
      tenants: [
        [TD, "member"],
        [TE, "member"],
      ],
    });

    expect(() => assertCanManage({ tenantId: TD, master: false }, t)).toThrow(
      ForbiddenError,
    );
  });

  it("dono: Master → 403", async () => {
    const t = await alvoDe({ master: true, tenants: [[TD, "member"]] });

    expect(() => assertCanManage({ tenantId: TD, master: false }, t)).toThrow(
      ForbiddenError,
    );
  });

  it("Master passa em tudo", async () => {
    const compartilhada = await alvoDe({
      tenants: [
        [TD, "member"],
        [TE, "member"],
      ],
    });
    const master = await alvoDe({ master: true, tenants: [[TD, "member"]] });

    for (const t of [compartilhada, master]) {
      expect(() =>
        assertCanManage({ tenantId: TD, master: true }, t),
      ).not.toThrow();
    }
  });
});

describe("listUsers", () => {
  it("fora do tenant padrão: só os membros ativos — nem o legado, nem o revogado, nem o de outro tenant", async () => {
    const membro = await usuario({ tenants: [[TD, "member"]] });
    const legado = await usuario({});
    const revogado = await usuario({ tenants: [[TD, "member", false]] });
    const deOutro = await usuario({ tenants: [[TE, "member"]] });

    const ids = (await listUsers({ tenantId: TD })).map((u) => u.id);

    expect(ids).toContain(membro.id);
    for (const fora of [legado.id, revogado.id, deOutro.id]) {
      expect(ids).not.toContain(fora);
    }
  });

  it("no tenant padrão: os membros E o legado — mas nunca o revogado", async () => {
    const legado = await usuario({});
    const revogado = await usuario({ tenants: [[PADRAO, "member", false]] });

    const ids = (await listUsers({ tenantId: PADRAO })).map((u) => u.id);

    expect(ids).toContain(legado.id);
    expect(ids).not.toContain(revogado.id);
  });
});

describe("conta de IA na edição", () => {
  it("não ganha senha nem vira administradora; o resto edita normalmente", async () => {
    const ia = await usuario({ kind: "AI", tenants: [[TD, "member"]] });
    const scope = scopeDe(TD);

    await expect(
      updateUser(ia.id, { password: "senha-nova" }, scope),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      updateUser(ia.id, { role: "admin" }, scope),
    ).rejects.toBeInstanceOf(BadRequestError);

    const editada = await updateUser(
      ia.id,
      { name: "Agente renomeado" },
      scope,
    );
    expect(editada).toMatchObject({ name: "Agente renomeado", kind: "AI" });
    const fresco = await prisma.user.findUniqueOrThrow({
      where: { id: ia.id },
    });
    expect(fresco.role).toBe("colaborador");
    expect(fresco.password).toBe("x");
  });
});
