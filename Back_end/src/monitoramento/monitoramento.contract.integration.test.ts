/**
 * Contrato Next ↔ Nest do domínio monitoramento (PR 7.5).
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

const SEGREDO = "segredo-contrato-monitoramento-somente-local";
const SPACE = "solar";
const TENANT = "leadforge";
const criados = {
  users: [] as string[],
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
      email: `${randomUUID()}@nest-monitoramento.test`,
      password: "x",
      name: "Pessoa Monitoramento",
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
  return {
    user,
    cookie: `authjs.session-token=${valor}; lf_space=${SPACE}`,
  };
}

describe("Nest monitoramento", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get(
      "/api/painel/monitoramento/resumo",
    );
    expect(r.status).toBe(401);
  });

  it("membro: 403 no resumo; owner: 200", async () => {
    const membro = await pessoa({ owner: false });
    const negado = await request(app.getHttpServer())
      .get("/api/painel/monitoramento/resumo")
      .set("Cookie", membro.cookie);
    expect(negado.status).toBe(403);

    const { cookie } = await pessoa({ owner: true });
    const ok = await request(app.getHttpServer())
      .get("/api/painel/monitoramento/resumo")
      .set("Cookie", cookie)
      .expect(200);
    expect(ok.body.indicadores).toBeTruthy();
    expect(ok.body.periodo).toBeTruthy();
    expect(Array.isArray(ok.body.usuarios)).toBe(true);
  });

  it("presenca e sessoes minhas (qualquer autenticado)", async () => {
    const { cookie } = await pessoa({ owner: false });

    const batida = await request(app.getHttpServer())
      .post("/api/painel/monitoramento/presenca")
      .set("Cookie", cookie)
      .send({ space: SPACE })
      .expect(200);
    expect(batida.body).toBeTruthy();

    const minhas = await request(app.getHttpServer())
      .get("/api/painel/monitoramento/sessoes?minhas=1")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(minhas.body.sessions)).toBe(true);
  });

  it("atividades e acessos (owner)", async () => {
    const { cookie } = await pessoa({ owner: true });
    const atividades = await request(app.getHttpServer())
      .get("/api/painel/monitoramento/atividades")
      .set("Cookie", cookie)
      .expect(200);
    expect(atividades.body).toBeTruthy();

    const acessos = await request(app.getHttpServer())
      .get("/api/painel/monitoramento/acessos")
      .set("Cookie", cookie)
      .expect(200);
    expect(acessos.body).toBeTruthy();
  });
});
