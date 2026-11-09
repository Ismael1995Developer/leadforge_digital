/**
 * Contrato Next ↔ Nest do domínio marca (PR 6.3).
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/marca/marca.contract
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

const SEGREDO = "segredo-contrato-marca-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `marca-a-${sfx}`;
installAgencyTenant(TA);
const criados = { users: [] as string[], tenants: [] as string[] };
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

/** PNG 1×1 mínimo válido (data URI). */
const PNG_MIN =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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
  await prisma.spaceBrand.deleteMany({
    where: { tenantId: "leadforge", space: SPACE },
  });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: TA } });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa(role: "admin" | "colaborador") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-marca.test`,
      password: "x",
      name: "Pessoa Marca",
      role,
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TA, userId: user.id, role: "member", active: true },
  });
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return {
    cookie: `authjs.session-token=${valor}; lf_space=${SPACE}`,
  };
}

describe("Nest marca — autenticação e permissão", () => {
  it("sem credencial: 401", async () => {
    for (const metodo of ["get", "put", "delete"] as const) {
      const r = await request(app.getHttpServer())[metodo]("/api/painel/marca");
      expect(r.status).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });

  it("colaborador: 403", async () => {
    const { cookie } = await pessoa("colaborador");
    const r = await request(app.getHttpServer())
      .get("/api/painel/marca")
      .set("Cookie", cookie);
    expect(r.status).toBe(403);
  });
});

describe("Nest marca — contrato com o Next", () => {
  it("GET/PUT/DELETE no shape do painel", async () => {
    const { cookie } = await pessoa("admin");
    const vazio = await request(app.getHttpServer())
      .get("/api/painel/marca")
      .set("Cookie", cookie)
      .expect(200);
    expect(vazio.body).toEqual({ hasLogo: false, logoData: null });

    await request(app.getHttpServer())
      .put("/api/painel/marca")
      .set("Cookie", cookie)
      .send({ logoData: PNG_MIN })
      .expect(200)
      .expect({ ok: true });

    const com = await request(app.getHttpServer())
      .get("/api/painel/marca")
      .set("Cookie", cookie)
      .expect(200);
    expect(com.body.hasLogo).toBe(true);
    expect(com.body.logoData).toBe(PNG_MIN);

    await request(app.getHttpServer())
      .delete("/api/painel/marca")
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  it("PUT sem logoData: 400", async () => {
    const { cookie } = await pessoa("admin");
    const r = await request(app.getHttpServer())
      .put("/api/painel/marca")
      .set("Cookie", cookie)
      .send({})
      .expect(400);
    expect(r.body.error).toMatch(/logoData/);
  });
});
