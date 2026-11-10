/**
 * Contrato Next ↔ Nest do domínio modelos-contrato (PR 8.2).
 *
 *   npx vitest run Back_end/src/modelos-contrato/modelos-contrato.contract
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

const SEGREDO = "segredo-contrato-modelos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `mdl-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  templates: [] as string[],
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
  if (criados.templates.length) {
    await prisma.contractTemplate.deleteMany({
      where: { id: { in: criados.templates.splice(0) } },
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
      email: `${randomUUID()}@nest-modelos.test`,
      password: "x",
      name: "Pessoa Modelos",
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

describe("Nest modelos-contrato — autenticação", () => {
  it("sem cookie → 401", async () => {
    const r = await request(app.getHttpServer()).get(
      "/api/painel/modelos-contrato",
    );
    expect(r.status).toBe(401);
  });

  it("membro não cria (exige dono da conta)", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .post("/api/painel/modelos-contrato")
      .set("Cookie", cookie)
      .send({ name: "X", content: "Texto do modelo {{cliente}}" });
    expect(r.status).toBe(403);
  });
});

describe("Nest modelos-contrato — contrato com o Next", () => {
  it("lista, cria, lê, atualiza e apaga", async () => {
    const { cookie } = await pessoa({ owner: true });

    const lista = await request(app.getHttpServer())
      .get("/api/painel/modelos-contrato")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.templates)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post("/api/painel/modelos-contrato")
      .set("Cookie", cookie)
      .send({
        name: `Modelo Nest ${sfx}`,
        content: `Contrato {{cliente}} — ${sfx}`,
      })
      .expect(201);
    expect(criado.body.template?.id).toBeTruthy();
    criados.templates.push(criado.body.template.id);

    const um = await request(app.getHttpServer())
      .get(`/api/painel/modelos-contrato/${criado.body.template.id as string}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.template.name).toBe(`Modelo Nest ${sfx}`);

    const patch = await request(app.getHttpServer())
      .patch(
        `/api/painel/modelos-contrato/${criado.body.template.id as string}`,
      )
      .set("Cookie", cookie)
      .send({ name: `Modelo Nest editado ${sfx}` })
      .expect(200);
    expect(patch.body.template.name).toBe(`Modelo Nest editado ${sfx}`);

    await request(app.getHttpServer())
      .delete(
        `/api/painel/modelos-contrato/${criado.body.template.id as string}`,
      )
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
    criados.templates = criados.templates.filter(
      (id) => id !== criado.body.template.id,
    );
  });
});
