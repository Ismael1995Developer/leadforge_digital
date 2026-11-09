/**
 * Contrato Next ↔ Nest do domínio acessos / Cofre (PR 7.4).
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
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
import { grantAgencyMembership } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-acessos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const criados = { users: [] as string[], accesses: [] as string[] };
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

afterEach(async () => {
  if (criados.accesses.length) {
    await prisma.clientAccess.deleteMany({
      where: { id: { in: criados.accesses.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-acessos.test`,
      password: "x",
      name: "Pessoa Acessos",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  await grantAgencyMembership(user.id);
  criados.users.push(user.id);
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest acessos", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/acessos");
    expect(r.status).toBe(401);
  });

  it("lista / cria / obtém / atualiza / apaga", async () => {
    const { cookie } = await pessoa();

    const lista = await request(app.getHttpServer())
      .get("/api/painel/acessos")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.accesses)).toBe(true);
    expect(lista.body.stats).toBeTruthy();

    const criado = await request(app.getHttpServer())
      .post("/api/painel/acessos")
      .set("Cookie", cookie)
      .send({
        platform: `NestCofre-${sfx}`,
        identifier: `user-${sfx}`,
        status: "ACTIVE",
        password: "segredo-teste",
      })
      .expect(201);
    expect(criado.body.access.id).toBeTruthy();
    criados.accesses.push(criado.body.access.id);

    const um = await request(app.getHttpServer())
      .get(`/api/painel/acessos/${criado.body.access.id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.access.platform).toBe(`NestCofre-${sfx}`);
    expect(um.body.access.password).toBe("segredo-teste");

    const patch = await request(app.getHttpServer())
      .patch(`/api/painel/acessos/${criado.body.access.id}`)
      .set("Cookie", cookie)
      .send({ holder: "Operador Nest" })
      .expect(200);
    expect(patch.body.access.holder).toBe("Operador Nest");

    await request(app.getHttpServer())
      .delete(`/api/painel/acessos/${criado.body.access.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  it("modelo de importação CSV", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get("/api/painel/acessos/import/template")
      .set("Cookie", cookie)
      .expect(200);
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    expect(String(r.text || r.body)).toMatch(/plataforma|platform/i);
  });
});
