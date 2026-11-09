/**
 * Contrato Next ↔ Nest do domínio contratos (Fase 8).
 *
 *   npx vitest run Back_end/src/contratos/contratos.contract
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

const SEGREDO = "segredo-contrato-contratos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `ctr-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  clauses: [] as string[],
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
  if (criados.clauses.length) {
    await prisma.serviceContractClause.deleteMany({
      where: { clauseId: { in: criados.clauses } },
    });
    await prisma.contractClause.deleteMany({
      where: { id: { in: criados.clauses.splice(0) } },
    });
  }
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
      email: `${randomUUID()}@nest-contratos.test`,
      password: "x",
      name: "Pessoa Contratos",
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

describe("Nest contratos — autenticação", () => {
  const rotas: Array<["get" | "post" | "patch" | "delete", string]> = [
    ["get", "/api/painel/contratos"],
    ["post", "/api/painel/contratos"],
    ["get", "/api/painel/contratos/clausulas"],
    ["post", "/api/painel/contratos/clausulas"],
    ["get", "/api/painel/contratos/clausulas/x"],
    ["get", "/api/painel/contratos/x"],
    ["patch", "/api/painel/contratos/x"],
    ["delete", "/api/painel/contratos/x"],
    ["get", "/api/painel/contratos/x/link"],
    ["get", "/api/painel/contratos/x/versoes"],
    ["get", "/api/painel/contratos/x/servicos-contratados"],
    ["post", "/api/painel/contratos/x/enviar"],
    ["post", "/api/painel/contratos/x/cancelar"],
    ["post", "/api/painel/contratos/x/reprocessar-cobranca"],
  ];

  it.each(rotas)("sem cookie: %s %s → 401", async (metodo, caminho) => {
    const r = await request(app.getHttpServer())[metodo](caminho);
    expect(r.status).toBe(401);
  });

  it("membro não cria cláusula (exige dono da conta)", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .post("/api/painel/contratos/clausulas")
      .set("Cookie", cookie)
      .send({ title: "X", content: "Texto da cláusula" });
    expect(r.status).toBe(403);
  });
});

describe("Nest contratos — contrato com o Next", () => {
  it("lista contratos e responde 404 para id inexistente", async () => {
    const { cookie } = await pessoa({ owner: false });

    const lista = await request(app.getHttpServer())
      .get("/api/painel/contratos?status=DRAFT")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.contracts)).toBe(true);

    await request(app.getHttpServer())
      .get(`/api/painel/contratos/inexistente-${sfx}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("POST de contrato com corpo inválido → 400", async () => {
    const { cookie } = await pessoa({ owner: false });
    await request(app.getHttpServer())
      .post("/api/painel/contratos")
      .set("Cookie", cookie)
      .send({})
      .expect(400);
  });

  it("cláusulas: lista, cria, lê, atualiza e apaga (rota estática antes de :id)", async () => {
    const { cookie } = await pessoa({ owner: true });

    const lista = await request(app.getHttpServer())
      .get("/api/painel/contratos/clausulas")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.clauses)).toBe(true);

    const criada = await request(app.getHttpServer())
      .post("/api/painel/contratos/clausulas")
      .set("Cookie", cookie)
      .send({ title: `Cláusula Nest ${sfx}`, content: `Texto ${sfx}` })
      .expect(201);
    const id = criada.body.clause?.id as string;
    expect(id).toBeTruthy();
    criados.clauses.push(id);

    const uma = await request(app.getHttpServer())
      .get(`/api/painel/contratos/clausulas/${id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(uma.body.clause.title).toBe(`Cláusula Nest ${sfx}`);

    const patch = await request(app.getHttpServer())
      .patch(`/api/painel/contratos/clausulas/${id}`)
      .set("Cookie", cookie)
      .send({ title: `Cláusula editada ${sfx}` })
      .expect(200);
    expect(patch.body.clause.title).toBe(`Cláusula editada ${sfx}`);

    await request(app.getHttpServer())
      .delete(`/api/painel/contratos/clausulas/${id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });

    await request(app.getHttpServer())
      .get(`/api/painel/contratos/clausulas/${id}`)
      .set("Cookie", cookie)
      .expect(404);
  });
});
