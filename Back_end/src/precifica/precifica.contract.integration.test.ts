/**
 * Contrato Next ↔ Nest do domínio precifica (fase 8).
 *
 *   npx vitest run Back_end/src/precifica/precifica.contract
 *
 * Só cobre o que não grava nada: autenticação (401), permissão (403, membro
 * não é dono) e validação Zod (400) — as três barreiras vêm antes de qualquer
 * escrita, então o teste não deixa dado para limpar além do tenant/usuário.
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
requireTestDatabaseUrl();
vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-precifica-somente-local";
const SPACE = "solar";
const BASE = "/api/painel/precifica";
const sfx = randomUUID().slice(0, 8);
const TA = `prc-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
};
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

beforeEach(async () => {
  await prisma.tenant.create({ data: { id: TA, slug: TA, name: TA } });
  criados.tenants.push(TA);
});

afterEach(async () => {
  await prisma.tenantMembership.deleteMany({ where: { tenantId: TA } });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa(opts: { owner?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-precifica.test`,
      password: "x",
      name: "Pessoa Precifica",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: TA,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest precifica — autenticação", () => {
  it.each([
    "/settings",
    "/sla",
    "/modelos-componente",
    "/custo-hora",
    "/historico-precos",
    "/dashboard",
    "/opcoes",
    "/external-addons",
    "/external-addons/capacidade",
    "/external-addons/custo-previsto",
    "/external-addons/custo-bolten/apuracao",
    "/external-addons/custo-bolten/margem",
  ])("GET %s sem cookie → 401", async (rota) => {
    const r = await request(app.getHttpServer()).get(`${BASE}${rota}`);
    expect(r.status).toBe(401);
  });

  it.each(["/simular", "/combos/simular", "/combos-ia"])(
    "POST %s sem cookie → 401",
    async (rota) => {
      const r = await request(app.getHttpServer())
        .post(`${BASE}${rota}`)
        .send({});
      expect(r.status).toBe(401);
    },
  );

  it("PUT /settings sem cookie → 401", async () => {
    const r = await request(app.getHttpServer())
      .put(`${BASE}/settings`)
      .send({});
    expect(r.status).toBe(401);
  });
});

describe("Nest precifica — permissão (requireTenantAdmin)", () => {
  it("membro não lê os parâmetros de precificação → 403", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .get(`${BASE}/settings`)
      .set("Cookie", cookie);
    expect(r.status).toBe(403);
  });

  it("membro não cria perfil de SLA → 403", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .post(`${BASE}/sla`)
      .set("Cookie", cookie)
      .send({ name: "SLA X", kind: "SUPPORT", additionalPct: 0.1 });
    expect(r.status).toBe(403);
  });

  it("membro não vê custo/margem Bolten → 403", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .get(`${BASE}/external-addons/custo-bolten/margem`)
      .set("Cookie", cookie);
    expect(r.status).toBe(403);
  });
});

describe("Nest precifica — validação Zod (mesmo formato do Next)", () => {
  it("POST /sla inválido → 400 { error, issues }", async () => {
    const { cookie } = await pessoa({ owner: true });
    const r = await request(app.getHttpServer())
      .post(`${BASE}/sla`)
      .set("Cookie", cookie)
      .send({});
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Dados inválidos.");
    expect(Array.isArray(r.body.issues)).toBe(true);
  });

  it("GET /custo-bolten/margem com competência inválida → 400", async () => {
    const { cookie } = await pessoa({ owner: true });
    const r = await request(app.getHttpServer())
      .get(`${BASE}/external-addons/custo-bolten/margem?competence=2026-13`)
      .set("Cookie", cookie);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Dados inválidos.");
  });

  it("POST /custo-bolten/apuracao com ação desconhecida → 400", async () => {
    const { cookie } = await pessoa({ owner: true });
    const r = await request(app.getHttpServer())
      .post(`${BASE}/external-addons/custo-bolten/apuracao`)
      .set("Cookie", cookie)
      .send({ action: "apagar", competence: "2026-10" });
    expect(r.status).toBe(400);
  });

  it("POST /simular inválido (autenticado) → 400", async () => {
    const { cookie } = await pessoa({ owner: false });
    // `{}` passa no Zod (todos os campos são opcionais) e cai na regra de
    // negócio "sem custo/hora" — não é o contrato de validação. Mandamos um
    // enum inválido para forçar o 400 de parse.
    const r = await request(app.getHttpServer())
      .post(`${BASE}/simular`)
      .set("Cookie", cookie)
      .send({ selectedTier: "invalido" });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Dados inválidos.");
  });
});
