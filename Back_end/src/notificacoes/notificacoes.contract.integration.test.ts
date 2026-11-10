/**
 * Contrato Next ↔ Nest do piloto Notificações (PR 5.1).
 *
 * Sobe o AppModule real (HTTP via supertest, Postgres de teste) e verifica:
 * - mesmos caminhos e corpos que as rotas Next em
 *   (reserva Next removida na Fase 11);
 * - 401 sem credencial; preferências recusam chave de API;
 * - listagem/marcação escopadas ao userId + tenant + spaces da sessão.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/notificacoes/notificacoes.contract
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
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-notificacoes-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `nctr-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  notifications: [] as string[],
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
  if (criados.notifications.length) {
    await prisma.notification.deleteMany({
      where: { id: { in: criados.notifications.splice(0) } },
    });
  }
  await prisma.userNotificationPreference.deleteMany({
    where: { tenantId: TA },
  });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa(opts: { spaces?: string[]; kind?: "HUMAN" | "AI" } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-notif.test`,
      password: "x",
      name: "Pessoa Notif",
      role: "colaborador",
      kind: opts.kind ?? "HUMAN",
      spaces: opts.spaces ?? [SPACE],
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
  return { user, cookie: `authjs.session-token=${valor}` };
}

async function notif(opts: {
  userId: string;
  space?: string;
  readAt?: Date | null;
}) {
  const row = await prisma.notification.create({
    data: {
      tenantId: TA,
      space: opts.space ?? SPACE,
      userId: opts.userId,
      type: "task.overdue",
      title: "Título",
      message: "Mensagem",
      readAt: opts.readAt ?? null,
    },
  });
  criados.notifications.push(row.id);
  return row;
}

describe("piloto Nest — autenticação e formato", () => {
  it("sem credencial: 401 no formato { error } em todos os endpoints", async () => {
    for (const [metodo, caminho] of [
      ["get", "/api/painel/notificacoes"],
      ["get", "/api/painel/notificacoes/nao-lidas"],
      ["post", "/api/painel/notificacoes/ler-todas"],
      ["get", "/api/painel/notificacoes/preferencias"],
      ["put", "/api/painel/notificacoes/preferencias"],
      ["post", "/api/painel/notificacoes/qualquer-id/ler"],
    ] as const) {
      const r = await request(app.getHttpServer())[metodo](caminho);
      expect(r.status, caminho).toBe(401);
      expect(Object.keys(r.body)).toEqual(["error"]);
    }
  });
});

describe("piloto Nest — contrato com a Central (lista / ler)", () => {
  it("GET lista: mesmo shape Next (notifications, total, page, pageSize)", async () => {
    const { user, cookie } = await pessoa();
    const n = await notif({ userId: user.id });
    const r = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
    });
    expect(r.body.notifications).toHaveLength(1);
    expect(r.body.notifications[0]).toMatchObject({
      id: n.id,
      type: "task.overdue",
      title: "Título",
      message: "Mensagem",
      readAt: null,
    });
    expect(typeof r.body.notifications[0].createdAt).toBe("string");
  });

  it("ignora userId/tenantId/space da query — escopo vem da sessão", async () => {
    const { user, cookie } = await pessoa();
    await notif({ userId: user.id });
    const r = await request(app.getHttpServer())
      .get(
        "/api/painel/notificacoes?userId=outro&tenantId=outro&space=marketing&spaces=marketing",
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body.total).toBe(1);
  });

  it("GET nao-lidas: { count } — só as do usuário/space", async () => {
    const { user, cookie } = await pessoa();
    await notif({ userId: user.id });
    await notif({ userId: user.id, readAt: new Date() });
    const r = await request(app.getHttpServer())
      .get("/api/painel/notificacoes/nao-lidas")
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body).toEqual({ count: 1 });
  });

  it("POST :id/ler → { ok: true }; id alheio → 404", async () => {
    const a = await pessoa();
    const b = await pessoa();
    const propria = await notif({ userId: a.user.id });
    const alheia = await notif({ userId: b.user.id });

    await request(app.getHttpServer())
      .post(`/api/painel/notificacoes/${propria.id}/ler`)
      .set("Cookie", a.cookie)
      .expect(200, { ok: true });

    const r = await request(app.getHttpServer())
      .post(`/api/painel/notificacoes/${alheia.id}/ler`)
      .set("Cookie", a.cookie);
    expect(r.status).toBe(404);
    expect(typeof r.body.error).toBe("string");
  });

  it("POST ler-todas marca só as do escopo", async () => {
    const { user, cookie } = await pessoa();
    await notif({ userId: user.id });
    await notif({ userId: user.id, space: "marketing" }); // space sem acesso
    const r = await request(app.getHttpServer())
      .post("/api/painel/notificacoes/ler-todas")
      .set("Cookie", cookie)
      .expect(200);
    expect(r.body).toMatchObject({ count: expect.any(Number) });
    expect(r.body.count).toBeGreaterThanOrEqual(1);
    const aindaNaoLidas = await prisma.notification.count({
      where: {
        tenantId: TA,
        userId: user.id,
        space: SPACE,
        readAt: null,
      },
    });
    expect(aindaNaoLidas).toBe(0);
  });
});

describe("piloto Nest — preferências (sessão obrigatória)", () => {
  it("GET devolve categorias com defaults; PUT grava override", async () => {
    const { cookie } = await pessoa();
    const get = await request(app.getHttpServer())
      .get("/api/painel/notificacoes/preferencias")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(get.body.preferences)).toBe(true);
    expect(get.body.preferences.length).toBeGreaterThan(0);
    expect(get.body.preferences[0]).toEqual(
      expect.objectContaining({
        key: expect.any(String),
        label: expect.any(String),
        description: expect.any(String),
        enabled: expect.any(Boolean),
      }),
    );

    const put = await request(app.getHttpServer())
      .put("/api/painel/notificacoes/preferencias")
      .set("Cookie", cookie)
      .send({ type: "task.overdue", enabled: false })
      .expect(200);
    const overdue = put.body.preferences.find(
      (p: { key: string }) => p.key === "task.overdue",
    );
    expect(overdue?.enabled).toBe(false);
  });

  it("chave de API: 403 em preferências (exige login no painel)", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@agente-notif.test`,
        password: "x",
        name: "Agente",
        role: "colaborador",
        kind: "AI",
        spaces: [SPACE],
      },
    });
    criados.users.push(user.id);
    await prisma.tenantMembership.create({
      data: { tenantId: TA, userId: user.id, role: "member", active: true },
    });
    const { key, prefix } = generateApiKey();
    await prisma.userApiKey.create({
      data: {
        tenantId: TA,
        userId: user.id,
        name: "t",
        prefix,
        keyHash: hashApiKey(key),
      },
    });
    const r = await request(app.getHttpServer())
      .get("/api/painel/notificacoes/preferencias")
      .set("Authorization", `Bearer ${key}`)
      .set("X-LeadForge-Space", SPACE);
    expect(r.status).toBe(403);
    expect(typeof r.body.error).toBe("string");
  });

  it("PUT com type desconhecido / corpo extra: 400", async () => {
    const { cookie } = await pessoa();
    const tipo = await request(app.getHttpServer())
      .put("/api/painel/notificacoes/preferencias")
      .set("Cookie", cookie)
      .send({ type: "system.critical", enabled: false });
    expect(tipo.status).toBe(400);

    const extra = await request(app.getHttpServer())
      .put("/api/painel/notificacoes/preferencias")
      .set("Cookie", cookie)
      .send({ type: "task.overdue", enabled: true, outro: 1 });
    expect(extra.status).toBe(400);
  });
});
