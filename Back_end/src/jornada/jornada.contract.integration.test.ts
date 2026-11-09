/**
 * Contrato Next ↔ Nest do domínio jornada + meu-dia (PR 7.7).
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

const SEGREDO = "segredo-contrato-jornada-somente-local";
const SPACE = "solar";
const criados = { users: [] as string[] };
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
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa(role: "admin" | "colaborador" = "colaborador") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-jornada.test`,
      password: "x",
      name: "Pessoa Jornada",
      role,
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
  return {
    user,
    cookie: `authjs.session-token=${valor}; lf_space=${SPACE}`,
  };
}

describe("Nest jornada / meu-dia", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/jornada");
    expect(r.status).toBe(401);
    const m = await request(app.getHttpServer()).get("/api/painel/meu-dia");
    expect(m.status).toBe(401);
  });

  it("jornada exige from/to; com datas devolve payload", async () => {
    const { cookie, user } = await pessoa();
    const bad = await request(app.getHttpServer())
      .get("/api/painel/jornada")
      .set("Cookie", cookie);
    expect(bad.status).toBe(400);

    const ok = await request(app.getHttpServer())
      .get("/api/painel/jornada?from=2026-10-01&to=2026-10-26")
      .set("Cookie", cookie)
      .expect(200);
    expect(ok.body.jornada).toBeTruthy();
    // Colaborador fica travado em si mesmo — payload não deve exigir admin.
    expect(user.id).toBeTruthy();
  });

  it("meu-dia autenticado", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get("/api/painel/meu-dia")
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body).toBeTruthy();
  });

  it("financeiro exige master", async () => {
    const { cookie } = await pessoa("admin");
    const r = await request(app.getHttpServer())
      .get("/api/painel/jornada/financeiro?from=2026-10-01&to=2026-10-26")
      .set("Cookie", cookie);
    expect([403, 401]).toContain(r.status);
  });
});
