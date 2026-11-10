/**
 * Contrato Next ↔ Nest do domínio equipe (PR 7.2).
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

const SEGREDO = "segredo-contrato-equipe-somente-local";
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

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-equipe.test`,
      password: "x",
      name: "Pessoa Equipe",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [SPACE],
      active: true,
    },
  });
  await grantAgencyMembership(user.id);
  criados.users.push(user.id);
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { user, cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest equipe", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/equipe");
    expect(r.status).toBe(401);
    expect(Object.keys(r.body)).toEqual(["error"]);
  });

  it("GET lista shape { team } com id e nome", async () => {
    const { user, cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get("/api/painel/equipe")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(r.body.team)).toBe(true);
    const self = r.body.team.find((m: { id: string }) => m.id === user.id);
    expect(self).toMatchObject({ id: user.id, name: "Pessoa Equipe" });
    expect(self).not.toHaveProperty("email");
    expect(self).not.toHaveProperty("password");
  });
});
