/**
 * Contrato Next ↔ Nest do domínio templates (PR 6.2).
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/templates/templates.contract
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

const SEGREDO = "segredo-contrato-templates-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `tmpl-a-${sfx}`;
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
    await prisma.messageTemplate.deleteMany({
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

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-templates.test`,
      password: "x",
      name: "Pessoa Templates",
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
  return {
    user,
    cookie: `authjs.session-token=${valor}; lf_space=${SPACE}`,
  };
}

describe("Nest templates — autenticação", () => {
  it("sem credencial: 401 no formato { error }", async () => {
    for (const [metodo, caminho] of [
      ["get", "/api/painel/templates"],
      ["post", "/api/painel/templates"],
      ["get", "/api/painel/templates/qualquer"],
      ["patch", "/api/painel/templates/qualquer"],
      ["delete", "/api/painel/templates/qualquer"],
      ["post", "/api/painel/templates/qualquer/duplicar"],
    ] as const) {
      const r = await request(app.getHttpServer())[metodo](caminho);
      expect(r.status, caminho).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });
});

describe("Nest templates — contrato com o Next", () => {
  it("CRUD + duplicar no shape { template(s) }", async () => {
    const { cookie } = await pessoa();
    const criado = await request(app.getHttpServer())
      .post("/api/painel/templates")
      .set("Cookie", cookie)
      .send({
        category: "comercial",
        title: `Tpl Nest ${sfx}`,
        body: "Olá {{nome}}",
        channel: "whatsapp",
      })
      .expect(201);
    expect(criado.body.template).toMatchObject({
      title: `Tpl Nest ${sfx}`,
      category: "comercial",
      space: SPACE,
      active: true,
    });
    criados.templates.push(criado.body.template.id);

    const lista = await request(app.getHttpServer())
      .get("/api/painel/templates")
      .set("Cookie", cookie)
      .expect(200);
    expect(
      lista.body.templates.some(
        (t: { id: string }) => t.id === criado.body.template.id,
      ),
    ).toBe(true);

    const um = await request(app.getHttpServer())
      .get(`/api/painel/templates/${criado.body.template.id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.template.id).toBe(criado.body.template.id);

    const copia = await request(app.getHttpServer())
      .post(`/api/painel/templates/${criado.body.template.id}/duplicar`)
      .set("Cookie", cookie)
      .expect(201);
    expect(copia.body.template.id).not.toBe(criado.body.template.id);
    expect(copia.body.template.title).toContain(`Tpl Nest ${sfx}`);
    criados.templates.push(copia.body.template.id);

    await request(app.getHttpServer())
      .patch(`/api/painel/templates/${criado.body.template.id}`)
      .set("Cookie", cookie)
      .send({ favorite: true })
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/painel/templates/${criado.body.template.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  it("POST inválido: 400 com issues", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .post("/api/painel/templates")
      .set("Cookie", cookie)
      .send({ category: "", title: "x", body: "" })
      .expect(400);
    expect(r.body.error).toBe("Dados inválidos.");
    expect(Array.isArray(r.body.issues)).toBe(true);
  });
});
