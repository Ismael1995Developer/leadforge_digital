/**
 * Contrato Next ↔ Nest do domínio propostas (fase 8): 401 em toda rota
 * protegida + fumaça mínima (lista, ordem estática antes de `:id`, admin-only,
 * validação Zod, 404).
 *
 *   npx vitest run Back_end/src/propostas/propostas.contract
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

const SEGREDO = "segredo-contrato-propostas-somente-local";
const SPACE = "solar";
const BASE = "/api/painel/propostas";
const sfx = randomUUID().slice(0, 8);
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
      email: `${randomUUID()}@nest-propostas.test`,
      password: "x",
      name: `Pessoa Propostas ${sfx}`,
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
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest propostas — sem credencial: 401", () => {
  const rotas: Array<["get" | "post" | "patch" | "delete", string]> = [
    ["get", BASE],
    ["post", BASE],
    ["get", `${BASE}/versoes`],
    ["post", `${BASE}/from-quote`],
    ["get", `${BASE}/x`],
    ["patch", `${BASE}/x`],
    ["delete", `${BASE}/x`],
    ["get", `${BASE}/x/versoes`],
    ["post", `${BASE}/x/aprovar`],
    ["post", `${BASE}/x/enviar`],
    ["post", `${BASE}/x/enviar-email`],
    ["post", `${BASE}/x/crm`],
    ["post", `${BASE}/x/definir-atual`],
    ["post", `${BASE}/x/realizado`],
    ["post", `${BASE}/x/renegociar`],
  ];

  it.each(rotas)("%s %s", async (metodo, caminho) => {
    const r = await request(app.getHttpServer())[metodo](caminho);
    expect(r.status).toBe(401);
  });
});

describe("Nest propostas — lista paginada (Feature-045.4)", () => {
  const prefixo = `Pag045 ${sfx}`;

  afterAll(async () => {
    await prisma.proposal.deleteMany({
      where: { title: { startsWith: prefixo } },
    });
  });

  it("150 propostas: devolve a página de 20, total e indicadores de todas", async () => {
    await prisma.proposal.createMany({
      data: Array.from({ length: 150 }, (_, i) => ({
        tenantId: "leadforge",
        space: SPACE,
        title: `${prefixo} ${String(i).padStart(3, "0")}`,
        total: 10,
        status: i < 30 ? ("ACCEPTED" as const) : ("SENT" as const),
      })),
    });
    const { cookie } = await pessoa();
    const q = encodeURIComponent(prefixo);

    const r = await request(app.getHttpServer())
      .get(`${BASE}?q=${q}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body.proposals).toHaveLength(20);
    expect(r.body).toMatchObject({ total: 150, page: 1, pageSize: 20 });
    // Indicadores sobre TODAS as do filtro, não só a página (avulsas: soma).
    expect(r.body.stats).toEqual({ count: 150, accepted: 30, total: 1500 });

    const ultima = await request(app.getHttpServer())
      .get(`${BASE}?q=${q}&page=8`)
      .set("Cookie", cookie)
      .expect(200);
    expect(ultima.body.proposals).toHaveLength(10);

    // Pedir "tudo" esbarra no teto.
    const teto = await request(app.getHttpServer())
      .get(`${BASE}?q=${q}&pageSize=1000`)
      .set("Cookie", cookie)
      .expect(200);
    expect(teto.body.proposals).toHaveLength(100);
  });
});

describe("Nest propostas — fumaça", () => {
  it("lista com sessão e ignora status inválido", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get(`${BASE}?status=NAO_EXISTE`)
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(r.body.proposals)).toBe(true);
  });

  it("/versoes é rota estática (não vira :id) e exige admin", async () => {
    const colab = await pessoa("colaborador");
    // Se caísse em `:id` seria 404 de proposta; admin-only devolve 403.
    await request(app.getHttpServer())
      .get(`${BASE}/versoes`)
      .set("Cookie", colab.cookie)
      .expect(403);

    const admin = await pessoa("admin");
    const r = await request(app.getHttpServer())
      .get(`${BASE}/versoes`)
      .set("Cookie", admin.cookie)
      .expect(200);
    expect(Array.isArray(r.body.versions)).toBe(true);
  });

  it("aprovar exige admin", async () => {
    const { cookie } = await pessoa("colaborador");
    await request(app.getHttpServer())
      .post(`${BASE}/inexistente/aprovar`)
      .set("Cookie", cookie)
      .expect(403);
  });

  it("corpo inválido → 400 (Zod) em criar, from-quote e realizado", async () => {
    const { cookie } = await pessoa();
    for (const caminho of [BASE, `${BASE}/from-quote`]) {
      const r = await request(app.getHttpServer())
        .post(caminho)
        .set("Cookie", cookie)
        .send({});
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("Dados inválidos.");
    }
    const r = await request(app.getHttpServer())
      .post(`${BASE}/inexistente/realizado`)
      .set("Cookie", cookie)
      .send({ realizedHours: -5 });
    expect(r.status).toBe(400);
  });

  it("proposta inexistente → 404", async () => {
    const { cookie } = await pessoa();
    await request(app.getHttpServer())
      .get(`${BASE}/inexistente-${sfx}`)
      .set("Cookie", cookie)
      .expect(404);
  });
});
