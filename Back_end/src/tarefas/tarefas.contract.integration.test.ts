/**
 * Contrato Next ↔ Nest do domínio tarefas (PR 7.8).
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

const SEGREDO = "segredo-contrato-tarefas-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const criados = { users: [] as string[], tasks: [] as string[] };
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
  if (criados.tasks.length) {
    const ids = criados.tasks.splice(0);
    await prisma.taskTimeEntry.deleteMany({ where: { taskId: { in: ids } } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-tarefas.test`,
      password: "x",
      name: "Pessoa Tarefas",
      role: "colaborador",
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
  return {
    user,
    cookie: `authjs.session-token=${valor}; lf_space=${SPACE}`,
  };
}

describe("Nest tarefas", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/tarefas");
    expect(r.status).toBe(401);
  });

  it("board / cria / obtém / timer start-stop / apaga", async () => {
    const { cookie } = await pessoa();

    const board = await request(app.getHttpServer())
      .get("/api/painel/tarefas")
      .set("Cookie", cookie)
      .expect(200);
    expect(board.body.board).toBeTruthy();
    expect(Array.isArray(board.body.tagCatalog)).toBe(true);

    const tags = await request(app.getHttpServer())
      .get("/api/painel/tarefas/tags")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(tags.body.tags)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post("/api/painel/tarefas")
      .set("Cookie", cookie)
      .send({
        title: `Nest tarefa ${sfx}`,
        workContext: "INTERNAL",
      })
      .expect(201);
    expect(criado.body.task.id).toBeTruthy();
    criados.tasks.push(criado.body.task.id);

    const um = await request(app.getHttpServer())
      .get(`/api/painel/tarefas/${criado.body.task.id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.task.title).toBe(`Nest tarefa ${sfx}`);

    await request(app.getHttpServer())
      .post(`/api/painel/tarefas/${criado.body.task.id}/timer/start`)
      .set("Cookie", cookie)
      .send({})
      .expect(200);

    const ativos = await request(app.getHttpServer())
      .get("/api/painel/tarefas/timers/ativos")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(ativos.body.sessions)).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/painel/tarefas/${criado.body.task.id}/timer/stop`)
      .set("Cookie", cookie)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/painel/tarefas/${criado.body.task.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });
});
