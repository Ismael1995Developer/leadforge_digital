/**
 * Bug-021, etapa I.3 — liberação explícita por rota (`@TenantScoped()`), pelo
 * caminho real do Nest: middleware de contexto → `AuthGuard` → handler.
 *
 * A rota liberada aqui é uma SONDA registrada só neste teste: nenhuma rota
 * real é marcada na I.3 (a lista `Back_end/infra/rotas-tenant-scoped.txt`
 * está vazia, garantido por `test/tenant-scope.arch.test.ts`).
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.tenant-scope.integration.test.ts --maxWorkers=1
 */

import "reflect-metadata";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));

import { Controller, Get, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { requireAdmin, requireMasterAdmin } from "@backend/lib/auth-guard";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  getActiveSpaceId,
  getAllowedSpaceIds,
} from "@backend/lib/spaces/server";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { AppModule } from "../app.module";
import { TenantScoped } from "../platform/auth.guard";

requireTestDatabaseUrl();

async function escopo() {
  return {
    tenant: await getCurrentTenantId(),
    espaco: await getActiveSpaceId(),
    espacos: await getAllowedSpaceIds(),
  };
}

async function negociosVisiveis() {
  const deals = await prisma.deal.findMany({
    where: {
      tenantId: await getCurrentTenantId(),
      space: await getActiveSpaceId(),
      title: { startsWith: "sonda-" },
    },
    select: { title: true },
  });
  return deals.map((d) => d.title).sort();
}

@Controller("api/sonda-tenant")
class SondaController {
  @TenantScoped()
  @Get("liberada")
  async liberada() {
    return escopo();
  }

  @Get("nao-liberada")
  async naoLiberada() {
    return escopo();
  }

  @TenantScoped()
  @Get("liberada/negocios")
  async negocios() {
    return negociosVisiveis();
  }

  @TenantScoped()
  @Get("liberada/admin")
  async admin() {
    await requireAdmin();
    return { ok: true };
  }

  @TenantScoped()
  @Get("liberada/master")
  async master() {
    await requireMasterAdmin();
    return { ok: true };
  }
}

const SEGREDO = "segredo-tenant-scope-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const AGENCIA = "leadforge";
let app: INestApplication;

const userIds: string[] = [];
const tenantIds: string[] = [];
const dealIds: string[] = [];

async function cookie(userId: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}`;
}

async function tenant(rotulo: string) {
  const id = `scope-${rotulo}-${randomUUID().slice(0, 8)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  // 017.2: o classificador só reconhece tenant que pertence a uma organização.
  await prisma.saasOrganization.create({
    data: { name: `org ${id}`, tenantId: id },
  });
  return id;
}

async function pessoa(opts: {
  rotulo: string;
  role?: "admin" | "colaborador";
  kind?: "HUMAN" | "AI";
  master?: boolean;
  active?: boolean;
  vinculos?: Array<{ tenantId: string; active?: boolean }>;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@scope-${opts.rotulo}.test`,
      password: "x",
      name: `Sonda ${opts.rotulo}`,
      role: opts.role ?? "colaborador",
      kind: opts.kind ?? "HUMAN",
      active: opts.active ?? true,
      isMasterAdmin: opts.master ?? false,
      twoFactorEnabled: opts.master ?? false,
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  for (const v of opts.vinculos ?? []) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: v.tenantId,
        userId: user.id,
        role: "member",
        active: v.active ?? true,
      },
    });
  }
  return user.id;
}

async function chave(tenantId: string) {
  const userId = await pessoa({
    rotulo: `agente-${tenantId}`,
    kind: "AI",
    vinculos: [{ tenantId }],
  });
  const { key, prefix } = generateApiKey();
  await prisma.userApiKey.create({
    data: { tenantId, userId, name: "sonda", prefix, keyHash: hashApiKey(key) },
  });
  return `Bearer ${key}`;
}

async function negocio(tenantId: string, title: string) {
  const deal = await prisma.deal.create({
    data: { tenantId, space: "marketing", title },
  });
  dealIds.push(deal.id);
}

const get = (path: string) =>
  request(app.getHttpServer()).get(`/api/sonda-tenant/${path}`);

let TA = "";
let TB = "";

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [SondaController],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
  TA = await tenant("a");
  TB = await tenant("b");
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.userApiKey.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("rota liberada × conta de tenant SaaS (I.3)", () => {
  it("liberada: o próprio tenant e marketing; não liberada: 403", async () => {
    const a = await pessoa({ rotulo: "a", vinculos: [{ tenantId: TA }] });
    const c = await cookie(a);

    const liberada = await get("liberada").set("Cookie", c);
    expect(liberada.status).toBe(200);
    expect(liberada.body).toEqual({
      tenant: TA,
      espaco: "marketing",
      espacos: ["marketing"],
    });

    const naoLiberada = await get("nao-liberada").set("Cookie", c);
    expect(naoLiberada.status).toBe(403);
    expect(JSON.stringify(naoLiberada.body)).not.toContain(TA);
  });

  it("tenant e espaço forjados por cookie, header e query são ignorados (IDOR)", async () => {
    const a = await pessoa({ rotulo: "forja", vinculos: [{ tenantId: TA }] });
    const res = await get(`liberada?tenantId=${TB}&space=solar`)
      .set(
        "Cookie",
        `${await cookie(a)}; lf_space=solar; lf_admin_tenant=${TB}`,
      )
      .set("X-LeadForge-Space", "myfamily")
      .set("X-Tenant-Id", TB);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      tenant: TA,
      espaco: "marketing",
      espacos: ["marketing"],
    });
  });

  it("A × B × agência: cada conta vê só os negócios do próprio tenant", async () => {
    await negocio(TA, "sonda-de-a");
    await negocio(TB, "sonda-de-b");
    await negocio(AGENCIA, `sonda-agencia-${randomUUID()}`);
    const a = await pessoa({ rotulo: "va", vinculos: [{ tenantId: TA }] });
    const b = await pessoa({ rotulo: "vb", vinculos: [{ tenantId: TB }] });

    const deA = await get("liberada/negocios").set("Cookie", await cookie(a));
    const deB = await get("liberada/negocios").set(
      "Cookie",
      `${await cookie(b)}; lf_admin_tenant=${TA}`,
    );
    expect(deA.body).toEqual(["sonda-de-a"]);
    expect(deB.body).toEqual(["sonda-de-b"]);
  });

  it("a liberação não concede privilégio: requireAdmin e requireMasterAdmin → 403", async () => {
    // Dono SaaS com `role: admin` gravado no banco (achado 11). Master NÃO
    // entra aqui: a flag é do operador da plataforma e o classificador o trata
    // como agência antes de olhar vínculos (`actor-tenancy.ts`).
    const dono = await pessoa({
      rotulo: "dono",
      role: "admin",
      vinculos: [{ tenantId: TA }],
    });
    const c = await cookie(dono);
    expect((await get("liberada/admin").set("Cookie", c)).status).toBe(403);
    expect((await get("liberada/master").set("Cookie", c)).status).toBe(403);
  });

  it("chave de API de tenant SaaS → 403 na rota liberada", async () => {
    const auth = await chave(TA);
    const res = await get("liberada").set("Authorization", auth);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(TA);
  });
});

describe("quem não é tenant nem agência continua negado (I.3)", () => {
  it("sem vínculo, vínculo revogado ou ambíguo → 403 nas duas rotas", async () => {
    const semVinculo = await pessoa({ rotulo: "sem" });
    const revogado = await pessoa({
      rotulo: "rev",
      vinculos: [{ tenantId: TA, active: false }],
    });
    const ambiguo = await pessoa({
      rotulo: "amb",
      vinculos: [{ tenantId: TA }, { tenantId: AGENCIA }],
    });
    for (const id of [semVinculo, revogado, ambiguo]) {
      const c = await cookie(id);
      expect((await get("liberada").set("Cookie", c)).status, id).toBe(403);
      expect((await get("nao-liberada").set("Cookie", c)).status, id).toBe(403);
    }
  });

  it("usuário inativo nunca chega ao handler", async () => {
    const inativo = await pessoa({
      rotulo: "inativo",
      active: false,
      vinculos: [{ tenantId: TA }],
    });
    const res = await get("liberada").set("Cookie", await cookie(inativo));
    expect([401, 403]).toContain(res.status);
  });

  it("sem identidade → 401", async () => {
    expect((await get("liberada")).status).toBe(401);
  });
});

describe("agência: a marca é indiferente (I.3)", () => {
  it("admin, colaborador, Master e chave da agência: 200 nos dois, mesmo resultado", async () => {
    const admin = await pessoa({
      rotulo: "ag-admin",
      role: "admin",
      vinculos: [{ tenantId: AGENCIA }],
    });
    const colaborador = await pessoa({
      rotulo: "ag-colab",
      vinculos: [{ tenantId: AGENCIA }],
    });
    const master = await pessoa({
      rotulo: "ag-master",
      role: "admin",
      master: true,
    });
    const atores: Array<[string, (r: request.Test) => request.Test]> = [];
    for (const [rotulo, id] of [
      ["admin", admin],
      ["colaborador", colaborador],
      ["master", master],
    ] as const) {
      const c = await cookie(id);
      atores.push([rotulo, (r) => r.set("Cookie", c)]);
    }
    const auth = await chave(AGENCIA);
    atores.push(["chave", (r) => r.set("Authorization", auth)]);

    for (const [rotulo, comoAtor] of atores) {
      const liberada = await comoAtor(get("liberada"));
      const naoLiberada = await comoAtor(get("nao-liberada"));
      expect(liberada.status, rotulo).toBe(200);
      expect(naoLiberada.status, rotulo).toBe(200);
      expect(liberada.body, rotulo).toEqual(naoLiberada.body);
      expect(liberada.body.tenant, rotulo).toBe(AGENCIA);
    }
  });

  it("admin da agência segue admin na rota liberada", async () => {
    const admin = await pessoa({
      rotulo: "ag-admin-2",
      role: "admin",
      vinculos: [{ tenantId: AGENCIA }],
    });
    const res = await get("liberada/admin").set("Cookie", await cookie(admin));
    expect(res.status).toBe(200);
  });
});
