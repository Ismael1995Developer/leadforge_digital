/**
 * Classificador de tenancy contra Postgres real (Bug-021, I.1).
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/tenant/actor-tenancy.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative, sep } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado fora do contexto de teste");
  }),
}));

import { runWithRequestContext } from "@backend/lib/auth/request-context";
import { isMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  resolveActorTenancy,
  type ActorPrincipal,
  type ActorTenancy,
} from "./actor-tenancy";

requireTestDatabaseUrl();

const AGENCY = "leadforge";
const OLD = new Date("2026-01-10T00:00:00Z");
// Espião passante e único: conta consultas e injeta falha. Não é restaurado
// (restaurar o delegate do Prisma deixa o método quebrado no resto do arquivo).
const consultaOriginal = prisma.user.findUnique.bind(prisma.user);
const consultas = vi
  .spyOn(prisma.user, "findUnique")
  .mockImplementation(((...args: unknown[]) =>
    (consultaOriginal as (...a: unknown[]) => unknown)(...args)) as never);
const userIds: string[] = [];
const tenantIds: string[] = [];

function ctx() {
  return {
    session: async () => null,
    header: () => null,
    cookie: () => null,
    setCookie: () => undefined,
  };
}

/** Cada chamada é uma requisição nova (contexto novo, sem memo). */
const classify = (principal: ActorPrincipal | null) =>
  runWithRequestContext(ctx(), () => resolveActorTenancy(principal));

async function criarUsuario(
  over: {
    role?: string;
    kind?: "HUMAN" | "AI";
    active?: boolean;
    isMasterAdmin?: boolean;
    createdAt?: Date;
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@tenancy.test`,
      password: "x",
      name: "Teste",
      role: over.role ?? "colaborador",
      kind: over.kind ?? "HUMAN",
      active: over.active ?? true,
      isMasterAdmin: over.isMasterAdmin ?? false,
      ...(over.createdAt ? { createdAt: over.createdAt } : {}),
    },
  });
  userIds.push(user.id);
  return user;
}

/**
 * Tenant SaaS de teste. Desde a 017.2 o classificador só reconhece tenant que
 * pertence a uma organização, então o padrão é criar a organização vinculada;
 * `semOrganizacao` cria o tenant solto (deve dar `tenant_not_linked`).
 */
async function criarTenant(
  rotulo: string,
  opts: { semOrganizacao?: boolean } = {},
) {
  const id = `ten-${rotulo}-${randomUUID().slice(0, 8)}`;
  tenantIds.push(id);
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  if (!opts.semOrganizacao) {
    await prisma.saasOrganization.create({
      data: { name: `org ${id}`, tenantId: id },
    });
  }
  return id;
}

const vincular = (userId: string, tenantId: string, active = true) =>
  prisma.tenantMembership.create({
    data: { tenantId, userId, role: "member", active },
  });

const sessao = (id: string): ActorPrincipal => ({ id, via: "session" });

beforeAll(async () => {
  await prisma.tenant.upsert({
    where: { id: AGENCY },
    update: {},
    create: { id: AGENCY, slug: AGENCY, name: "LeadForge" },
  });
});

afterAll(async () => {
  await prisma.saasSignupDraft.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("agência, SaaS A e SaaS B", () => {
  it("separa agência, tenant A e tenant B pelo vínculo no banco", async () => {
    const [staff, a, b] = await Promise.all([
      criarUsuario({ role: "admin" }),
      criarUsuario(),
      criarUsuario(),
    ]);
    const tenantA = await criarTenant("a");
    const tenantB = await criarTenant("b");
    await vincular(staff.id, AGENCY);
    await vincular(a.id, tenantA);
    await vincular(b.id, tenantB);

    expect(await classify(sessao(staff.id))).toMatchObject({
      kind: "agency",
      tenantId: AGENCY,
    });
    expect(await classify(sessao(a.id))).toEqual({
      kind: "tenant",
      tenantId: tenantA,
      basis: "single_membership",
    });
    expect(await classify(sessao(b.id))).toEqual({
      kind: "tenant",
      tenantId: tenantB,
      basis: "single_membership",
    });
  });

  it("claims forjadas no principal não mudam o resultado", async () => {
    const a = await criarUsuario();
    const tenantA = await criarTenant("claim");
    await vincular(a.id, tenantA);
    const forjado = {
      id: a.id,
      via: "session",
      tenantId: AGENCY,
      role: "admin",
    } as ActorPrincipal;
    expect(await classify(forjado)).toMatchObject({
      kind: "tenant",
      tenantId: tenantA,
    });
  });
});

describe("tenant sem organização (017.2)", () => {
  it("vínculo vivo em tenant que não é da agência nem de organização: tenant_not_linked", async () => {
    const solto = await criarTenant("solto", { semOrganizacao: true });
    const pessoa = await criarUsuario({});
    await vincular(pessoa.id, solto);
    expect(await classify(sessao(pessoa.id))).toEqual({
      kind: "denied",
      reason: "tenant_not_linked",
    });
  });
});

describe("cadastro e Hub (conta do cadastro)", () => {
  it("cadastro não provisionado é negado; provisionado vira tenant", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Oficina Tenancy",
      email: `${randomUUID()}@cadastro-tenancy.test`,
      password: "senha-longa",
    });
    if (registered.outcome !== "created") throw new Error("cadastro falhou");
    userIds.push(registered.userId);

    expect(await classify(sessao(registered.userId))).toEqual({
      kind: "denied",
      reason: "signup_not_provisioned",
    });

    const tenant = await criarTenant("prov");
    await vincular(registered.userId, tenant);
    expect(await classify(sessao(registered.userId))).toMatchObject({
      kind: "tenant",
      tenantId: tenant,
    });
  });

  it("a conta do Hub é conta de cadastro: nunca é agência", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Cliente do Hub",
      email: `${randomUUID()}@hub-tenancy.test`,
      password: "senha-longa",
    });
    if (registered.outcome !== "created") throw new Error("cadastro falhou");
    userIds.push(registered.userId);
    const r = await classify(sessao(registered.userId));
    expect(r.kind).not.toBe("agency");
  });

  it("rascunho + vínculo da agência é ambíguo e nega", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Ambígua",
      email: `${randomUUID()}@ambigua-tenancy.test`,
      password: "senha-longa",
    });
    if (registered.outcome !== "created") throw new Error("cadastro falhou");
    userIds.push(registered.userId);
    await vincular(registered.userId, AGENCY);
    expect(await classify(sessao(registered.userId))).toEqual({
      kind: "denied",
      reason: "draft_with_agency_membership",
    });
  });
});

describe("identidades legadas", () => {
  it("anterior ao corte e sem vínculo: createdAt não basta, nega", async () => {
    const legado = await criarUsuario({ role: "admin", createdAt: OLD });
    expect(await classify(sessao(legado.id))).toEqual({
      kind: "denied",
      reason: "no_membership",
    });
  });

  it("criada depois do corte e sem vínculo: nega", async () => {
    const novo = await criarUsuario({ role: "admin" });
    expect(await classify(sessao(novo.id))).toEqual({
      kind: "denied",
      reason: "no_membership",
    });
  });

  it("legada com vínculo revogado: revogada", async () => {
    const ex = await criarUsuario({ createdAt: OLD });
    await vincular(ex.id, AGENCY, false);
    expect(await classify(sessao(ex.id))).toEqual({
      kind: "denied",
      reason: "membership_revoked",
    });
  });
});

describe("Master", () => {
  it("coincide com isMasterAdmin() do guard para todas as combinações", async () => {
    const combos = [
      { role: "admin", isMasterAdmin: true, active: true },
      { role: "admin", isMasterAdmin: true, active: false },
      { role: "colaborador", isMasterAdmin: true, active: true },
      { role: "admin", isMasterAdmin: false, active: true },
    ];
    for (const c of combos) {
      const u = await criarUsuario(c);
      const guard = await isMasterAdmin(u.id);
      const r = await classify(sessao(u.id));
      expect(
        r.kind === "agency" && r.basis === "master",
        JSON.stringify(c),
      ).toBe(guard);
    }
  });

  it("Master sem nenhum vínculo é agência; flag sem papel admin não é", async () => {
    const m = await criarUsuario({ role: "admin", isMasterAdmin: true });
    expect(await classify(sessao(m.id))).toMatchObject({ basis: "master" });
    const falso = await criarUsuario({
      role: "colaborador",
      isMasterAdmin: true,
    });
    expect((await classify(sessao(falso.id))).kind).toBe("denied");
  });
});

describe("chaves de API", () => {
  it("classifica pelo vínculo do agente no tenant da chave", async () => {
    const tenantA = await criarTenant("key");
    const agente = await criarUsuario({ kind: "AI" });
    await vincular(agente.id, AGENCY);
    await vincular(agente.id, tenantA);

    expect(
      await classify({ id: agente.id, via: "api-key", tenantId: AGENCY }),
    ).toEqual({ kind: "agency", tenantId: AGENCY, basis: "api_key_agency" });
    expect(
      await classify({ id: agente.id, via: "api-key", tenantId: tenantA }),
    ).toEqual({ kind: "tenant", tenantId: tenantA, basis: "api_key" });
  });

  it("tenant sem vínculo ativo, agente inativo ou humano: nega", async () => {
    const outro = await criarTenant("key2");
    const semVinculo = await criarUsuario({ kind: "AI" });
    await vincular(semVinculo.id, AGENCY);
    expect(
      await classify({ id: semVinculo.id, via: "api-key", tenantId: outro }),
    ).toMatchObject({ reason: "api_key_membership_invalid" });

    const inativo = await criarUsuario({ kind: "AI", active: false });
    await vincular(inativo.id, AGENCY);
    expect(
      await classify({ id: inativo.id, via: "api-key", tenantId: AGENCY }),
    ).toMatchObject({ reason: "user_inactive" });

    const humano = await criarUsuario();
    await vincular(humano.id, AGENCY);
    expect(
      await classify({ id: humano.id, via: "api-key", tenantId: AGENCY }),
    ).toMatchObject({ reason: "api_key_user_invalid" });
  });

  it("agente em sessão de login é negado", async () => {
    const agente = await criarUsuario({ kind: "AI" });
    await vincular(agente.id, AGENCY);
    expect(await classify(sessao(agente.id))).toMatchObject({
      reason: "non_human_session",
    });
  });
});

describe("vínculos inativos, múltiplos e revogação", () => {
  it("vínculo inativo e múltiplos vínculos ativos falham fechado", async () => {
    const inativo = await criarUsuario();
    await vincular(inativo.id, AGENCY, false);
    expect(await classify(sessao(inativo.id))).toMatchObject({
      reason: "membership_revoked",
    });

    const dois = await criarUsuario();
    const t1 = await criarTenant("m1");
    const t2 = await criarTenant("m2");
    await vincular(dois.id, t1);
    await vincular(dois.id, t2);
    expect(await classify(sessao(dois.id))).toMatchObject({
      reason: "multiple_memberships",
    });
  });

  it("tenant desativado derruba o vínculo", async () => {
    const u = await criarUsuario();
    const t = await criarTenant("off");
    await vincular(u.id, t);
    expect((await classify(sessao(u.id))).kind).toBe("tenant");
    await prisma.tenant.update({ where: { id: t }, data: { active: false } });
    expect(await classify(sessao(u.id))).toMatchObject({
      reason: "membership_revoked",
    });
  });

  it("revogação vale na requisição seguinte (sem cache entre requisições)", async () => {
    const u = await criarUsuario({ role: "admin" });
    await vincular(u.id, AGENCY);
    expect((await classify(sessao(u.id))).kind).toBe("agency");

    await prisma.tenantMembership.updateMany({
      where: { userId: u.id },
      data: { active: false },
    });
    expect(await classify(sessao(u.id))).toMatchObject({
      reason: "membership_revoked",
    });

    await prisma.tenantMembership.updateMany({
      where: { userId: u.id },
      data: { active: true },
    });
    await prisma.user.update({ where: { id: u.id }, data: { active: false } });
    expect(await classify(sessao(u.id))).toMatchObject({
      reason: "user_inactive",
    });
  });
});

describe("memoização por requisição", () => {
  it("uma consulta por requisição; outra requisição consulta de novo", async () => {
    const u = await criarUsuario();
    await vincular(u.id, AGENCY);
    consultas.mockClear();
    const dentro = await runWithRequestContext(ctx(), async () => [
      await resolveActorTenancy(sessao(u.id)),
      await resolveActorTenancy(sessao(u.id)),
      await resolveActorTenancy(sessao(u.id)),
    ]);
    expect(new Set(dentro.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(dentro[0].kind).toBe("agency");
    expect(consultas).toHaveBeenCalledTimes(1);

    await classify(sessao(u.id));
    expect(consultas).toHaveBeenCalledTimes(2);
  });

  it("dentro da requisição o resultado não muda; na seguinte já reflete a revogação", async () => {
    const u = await criarUsuario({ role: "admin" });
    await vincular(u.id, AGENCY);
    const dentro = await runWithRequestContext(ctx(), async () => {
      const antes = await resolveActorTenancy(sessao(u.id));
      await prisma.tenantMembership.updateMany({
        where: { userId: u.id },
        data: { active: false },
      });
      const depois = await resolveActorTenancy(sessao(u.id));
      return { antes, depois };
    });
    expect(dentro.antes).toEqual(dentro.depois);
    expect(await classify(sessao(u.id))).toMatchObject({
      reason: "membership_revoked",
    });
  });

  it("chaves de tenants diferentes do mesmo agente não colidem no memo", async () => {
    const t = await criarTenant("memo");
    const agente = await criarUsuario({ kind: "AI" });
    await vincular(agente.id, AGENCY);
    await vincular(agente.id, t);
    const [a, b] = await runWithRequestContext(ctx(), async () => [
      await resolveActorTenancy({
        id: agente.id,
        via: "api-key",
        tenantId: AGENCY,
      }),
      await resolveActorTenancy({ id: agente.id, via: "api-key", tenantId: t }),
    ]);
    expect(a.kind).toBe("agency");
    expect(b.kind).toBe("tenant");
  });
});

describe("erro de banco", () => {
  it("falha de leitura nega, não lança e não fica memorizada", async () => {
    const u = await criarUsuario();
    await vincular(u.id, AGENCY);
    consultas.mockRejectedValueOnce(new Error("conexão perdida"));
    const [falha, depois] = await runWithRequestContext(ctx(), async () => [
      await resolveActorTenancy(sessao(u.id)),
      await resolveActorTenancy(sessao(u.id)),
    ]);
    expect(falha).toEqual({ kind: "denied", reason: "lookup_failed" });
    expect(depois.kind).toBe("agency");
  });

  it("tenant padrão configurado em branco nega (config_error)", async () => {
    const u = await criarUsuario();
    await vincular(u.id, AGENCY);
    const original = process.env.DEFAULT_TENANT_ID;
    process.env.DEFAULT_TENANT_ID = "   ";
    try {
      expect(await classify(sessao(u.id))).toEqual({
        kind: "denied",
        reason: "config_error",
      });
    } finally {
      if (original === undefined) delete process.env.DEFAULT_TENANT_ID;
      else process.env.DEFAULT_TENANT_ID = original;
    }
  });

  it("principal ausente ou sem id nega", async () => {
    expect(await classify(null)).toEqual({
      kind: "denied",
      reason: "invalid_principal",
    });
    expect(await classify({ via: "session" })).toMatchObject({
      reason: "invalid_principal",
    });
    expect(await classify({ id: randomUUID(), via: "session" })).toEqual({
      kind: "denied",
      reason: "unknown_user",
    });
  });
});

describe("não concede acesso por si só (I.1)", () => {
  const RAIZ = process.cwd();
  const ARQUIVO = join(
    RAIZ,
    "Back_end",
    "src",
    "lib",
    "tenant",
    "actor-tenancy.ts",
  );

  function ts(dir: string, saida: string[] = []): string[] {
    for (const nome of readdirSync(dir)) {
      if (["node_modules", ".next", "gateway"].includes(nome)) continue;
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) ts(caminho, saida);
      else if (/\.(ts|tsx)$/.test(nome)) saida.push(caminho);
    }
    return saida;
  }

  it("só lê o banco: nenhuma escrita no classificador", () => {
    const fonte = readFileSync(ARQUIVO, "utf8");
    expect(
      /prisma\.\w+\.(create|update|upsert|delete|deleteMany|updateMany|createMany)\(/.test(
        fonte,
      ),
    ).toBe(false);
    expect(/\$executeRaw|\$queryRaw|console\./.test(fonte)).toBe(false);
  });

  it("só os pontos de ligação da I.2 o importam", () => {
    const ligados: string[] = [];
    for (const raiz of ["Back_end/src", "Front_End/src", "scripts"]) {
      for (const f of ts(join(RAIZ, raiz))) {
        const rel = relative(RAIZ, f);
        if (f === ARQUIVO || /\.test\.tsx?$/.test(f)) continue;
        if (/actor-tenancy/.test(readFileSync(f, "utf8")))
          ligados.push(rel.split(sep).join("/"));
      }
    }
    // Ligação (Bug-021, I.2): o guard único e o layout do painel; `panel-access`
    // só usa o tipo. I.3: `requireTenantAuth` (rotas liberadas a tenant SaaS).
    // Feature-017.6: o layout do `/flow` e a página `/cadastro/painel` só o
    // usam para decidir PARA ONDE a sessão vai (tenant → /flow, agência →
    // /dashboard, rascunho → cadastro); dado e permissão seguem nos guards.
    // Qualquer outro importador é uma ligação nova: revisar.
    expect(ligados.sort()).toEqual([
      "Back_end/src/lib/auth-guard.ts",
      "Back_end/src/lib/saas-signup/guard.ts",
      "Back_end/src/lib/tenant/panel-access.ts",
      "Front_End/src/app/(flow)/flow/layout.tsx",
      "Front_End/src/app/(panel)/layout.tsx",
      "Front_End/src/app/cadastro/painel/page.tsx",
    ]);
  });

  it("o resultado é só descrição: o classificador não autoriza nada por si", async () => {
    const u = await criarUsuario({ role: "admin" });
    await vincular(u.id, AGENCY);
    const r: ActorTenancy = await classify(sessao(u.id));
    expect(Object.keys(r).sort()).toEqual(["basis", "kind", "tenantId"]);
  });
});
