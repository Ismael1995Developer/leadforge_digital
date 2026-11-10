/**
 * Contrato Next ↔ Nest do domínio logos-clientes (PR 6.4).
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/logos-clientes/logos-clientes.contract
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

const SEGREDO = "segredo-contrato-logos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `logos-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  logos: [] as string[],
};
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

/** PNG 1×1 mínimo. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
  if (criados.logos.length) {
    const rows = await prisma.clientLogo.findMany({
      where: { id: { in: criados.logos.splice(0) } },
      select: { id: true, logoPath: true },
    });
    await prisma.clientLogo.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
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

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-logos.test`,
      password: "x",
      name: "Pessoa Logos",
      role: "colaborador",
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
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest logos-clientes — autenticação", () => {
  it("sem credencial: 401", async () => {
    for (const [metodo, caminho] of [
      ["get", "/api/painel/logos-clientes"],
      ["post", "/api/painel/logos-clientes"],
      ["post", "/api/painel/logos-clientes/reordenar"],
      ["patch", "/api/painel/logos-clientes/qualquer"],
      ["delete", "/api/painel/logos-clientes/qualquer"],
    ] as const) {
      const r = await request(app.getHttpServer())[metodo](caminho);
      expect(r.status, caminho).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });
});

describe("Nest logos-clientes — contrato com o Next", () => {
  it("lista / cria multipart / patch / reordenar / delete", async () => {
    const { cookie } = await pessoa();

    const criado = await request(app.getHttpServer())
      .post("/api/painel/logos-clientes")
      .set("Cookie", cookie)
      .field("nome", `Cliente ${sfx}`)
      .attach("file", PNG, "logo.png")
      .expect(201);
    expect(criado.body.logo).toMatchObject({
      nome: `Cliente ${sfx}`,
      active: true,
    });
    criados.logos.push(criado.body.logo.id);

    const lista = await request(app.getHttpServer())
      .get("/api/painel/logos-clientes")
      .set("Cookie", cookie)
      .expect(200);
    expect(
      lista.body.logos.some(
        (l: { id: string }) => l.id === criado.body.logo.id,
      ),
    ).toBe(true);

    await request(app.getHttpServer())
      .patch(`/api/painel/logos-clientes/${criado.body.logo.id}`)
      .set("Cookie", cookie)
      .send({ active: false })
      .expect(200);

    await request(app.getHttpServer())
      .post("/api/painel/logos-clientes/reordenar")
      .set("Cookie", cookie)
      .send({ ids: [criado.body.logo.id] })
      .expect(200)
      .expect({ ok: true });

    await request(app.getHttpServer())
      .delete(`/api/painel/logos-clientes/${criado.body.logo.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });
});
