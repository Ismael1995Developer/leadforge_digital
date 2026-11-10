/**
 * Contrato Next ↔ Nest do domínio checklist-templates (PR 6.1).
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/checklist-templates/checklist-templates.contract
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
import { BUILTIN_CHECKLIST_TEMPLATES } from "@backend/lib/checklist-templates/templates";
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-checklist-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `cctr-a-${sfx}`;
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
    await prisma.checklistTemplate.deleteMany({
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
      email: `${randomUUID()}@nest-checklist.test`,
      password: "x",
      name: "Pessoa Checklist",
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

describe("Nest checklist-templates — autenticação", () => {
  it("sem credencial: 401 no formato { error }", async () => {
    for (const [metodo, caminho] of [
      ["get", "/api/painel/checklist-templates"],
      ["post", "/api/painel/checklist-templates"],
      ["patch", "/api/painel/checklist-templates/qualquer"],
      ["delete", "/api/painel/checklist-templates/qualquer"],
    ] as const) {
      const r = await request(app.getHttpServer())[metodo](caminho);
      expect(r.status, caminho).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });
});

describe("Nest checklist-templates — contrato com o Next", () => {
  it("GET lista: inclui built-ins no shape { templates }", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get("/api/painel/checklist-templates")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(r.body.templates)).toBe(true);
    expect(r.body.templates.length).toBeGreaterThanOrEqual(
      BUILTIN_CHECKLIST_TEMPLATES.length,
    );
    const builtin = r.body.templates.find(
      (t: { ref: string }) => t.ref === "desenvolvimento-software",
    );
    expect(builtin).toMatchObject({
      ref: "desenvolvimento-software",
      builtin: true,
      active: true,
    });
  });

  it("POST cria customizado (201) e PATCH/DELETE operam no id", async () => {
    const { cookie } = await pessoa();
    const criado = await request(app.getHttpServer())
      .post("/api/painel/checklist-templates")
      .set("Cookie", cookie)
      .send({
        name: `Modelo Nest ${sfx}`,
        items: [{ text: "Item um" }, { text: "Item dois" }],
        space: SPACE,
      })
      .expect(201);
    expect(criado.body.template).toMatchObject({
      name: `Modelo Nest ${sfx}`,
      builtin: false,
      active: true,
      space: SPACE,
    });
    expect(criado.body.template.ref).toBeTruthy();
    criados.templates.push(criado.body.template.ref);

    const atualizado = await request(app.getHttpServer())
      .patch(`/api/painel/checklist-templates/${criado.body.template.ref}`)
      .set("Cookie", cookie)
      .send({ active: false })
      .expect(200);
    expect(atualizado.body.template.active).toBe(false);

    await request(app.getHttpServer())
      .delete(`/api/painel/checklist-templates/${criado.body.template.ref}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  it("POST inválido: 400 com issues (paridade Next)", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .post("/api/painel/checklist-templates")
      .set("Cookie", cookie)
      .send({ name: "x", items: [] })
      .expect(400);
    expect(r.body.error).toBe("Dados inválidos.");
    expect(Array.isArray(r.body.issues)).toBe(true);
  });
});
