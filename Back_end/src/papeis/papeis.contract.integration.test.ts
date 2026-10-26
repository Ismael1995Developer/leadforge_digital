/**
 * Contrato Next ↔ Nest do domínio papeis (PR 7.1).
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/papeis/papeis.contract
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

const SEGREDO = "segredo-contrato-papeis-somente-local";
const SPACE = "solar";
const TENANT = "leadforge";
const sfx = randomUUID().slice(0, 8);
const criados = {
  users: [] as string[],
  roles: [] as string[],
  memberships: [] as string[],
};
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  await prisma.tenant.upsert({
    where: { id: TENANT },
    create: { id: TENANT, slug: TENANT, name: "LeadForge" },
    update: {},
  });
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
  if (criados.roles.length) {
    await prisma.teamRole.deleteMany({
      where: { id: { in: criados.roles.splice(0) } },
    });
  }
  if (criados.memberships.length) {
    await prisma.tenantMembership.deleteMany({
      where: { id: { in: criados.memberships.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa(opts: { owner?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-papeis.test`,
      password: "x",
      name: "Pessoa Papeis",
      role: "admin",
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  const membership = await prisma.tenantMembership.create({
    data: {
      tenantId: TENANT,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  criados.memberships.push(membership.id);
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest papeis — autenticação", () => {
  it("sem credencial: 401", async () => {
    for (const [metodo, caminho] of [
      ["get", "/api/painel/papeis"],
      ["post", "/api/painel/papeis"],
      ["get", "/api/painel/papeis/qualquer"],
      ["patch", "/api/painel/papeis/qualquer"],
      ["delete", "/api/painel/papeis/qualquer"],
    ] as const) {
      const r = await request(app.getHttpServer())[metodo](caminho);
      expect(r.status, caminho).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });
});

describe("Nest papeis — contrato com o Next", () => {
  it("lista / cria (owner) / patch / delete", async () => {
    const { cookie } = await pessoa({ owner: true });
    const lista = await request(app.getHttpServer())
      .get("/api/painel/papeis")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.roles)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post("/api/painel/papeis")
      .set("Cookie", cookie)
      .send({ name: `Função Nest ${sfx}` })
      .expect(201);
    expect(criado.body.role).toMatchObject({
      name: `Função Nest ${sfx}`,
      space: SPACE,
    });
    criados.roles.push(criado.body.role.id);

    await request(app.getHttpServer())
      .get(`/api/painel/papeis/${criado.body.role.id}`)
      .set("Cookie", cookie)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/painel/papeis/${criado.body.role.id}`)
      .set("Cookie", cookie)
      .send({ name: `Função Nest ${sfx} b` })
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/painel/papeis/${criado.body.role.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  it("POST sem ser dono: 403", async () => {
    const { cookie } = await pessoa({ owner: false });
    const r = await request(app.getHttpServer())
      .post("/api/painel/papeis")
      .set("Cookie", cookie)
      .send({ name: "Negado" });
    expect(r.status).toBe(403);
  });
});
