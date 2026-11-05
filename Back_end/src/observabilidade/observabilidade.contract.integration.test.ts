/**
 * Contrato Next ↔ Nest do domínio observabilidade (PR 7.9).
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

const SEGREDO = "segredo-contrato-observabilidade-somente-local";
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

async function pessoa(opts: { master?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-obs.test`,
      password: "x",
      name: "Pessoa Obs",
      role: "admin",
      kind: "HUMAN",
      spaces: [SPACE],
      isMasterAdmin: Boolean(opts.master),
      twoFactorEnabled: Boolean(opts.master),
    },
  });
  criados.users.push(user.id);
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest observabilidade", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get(
      "/api/painel/observabilidade/logs",
    );
    expect(r.status).toBe(401);
  });

  it("admin comum: 403; master: 200", async () => {
    const comum = await pessoa({ master: false });
    const negado = await request(app.getHttpServer())
      .get("/api/painel/observabilidade/logs")
      .set("Cookie", comum.cookie);
    expect(negado.status).toBe(403);

    const { cookie } = await pessoa({ master: true });
    const ok = await request(app.getHttpServer())
      .get("/api/painel/observabilidade/logs")
      .set("Cookie", cookie)
      .expect(200);
    expect(ok.body).toBeTruthy();
  });
});
