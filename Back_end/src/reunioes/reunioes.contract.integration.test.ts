/**
 * Contrato Next ↔ Nest do domínio reunioes (PR 7.6).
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

const SEGREDO = "segredo-contrato-reunioes-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const criados = {
  users: [] as string[],
  meetings: [] as string[],
  tasks: [] as string[],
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

afterEach(async () => {
  if (criados.meetings.length) {
    await prisma.meeting.deleteMany({
      where: { id: { in: criados.meetings.splice(0) } },
    });
  }
  if (criados.tasks.length) {
    await prisma.task.deleteMany({
      where: { id: { in: criados.tasks.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-reunioes.test`,
      password: "x",
      name: "Pessoa Reunioes",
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
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest reunioes", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/reunioes");
    expect(r.status).toBe(401);
  });

  it("lista templates / inicia / obtém / cancela", async () => {
    const { cookie } = await pessoa();

    const templates = await request(app.getHttpServer())
      .get("/api/painel/reunioes/templates")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(templates.body.templates)).toBe(true);
    expect(
      templates.body.templates.some(
        (t: { ref: string }) => t.ref === "alinhamento",
      ),
    ).toBe(true);

    const lista = await request(app.getHttpServer())
      .get("/api/painel/reunioes")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.meetings)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post("/api/painel/reunioes")
      .set("Cookie", cookie)
      .send({
        templateRef: "alinhamento",
        title: `Nest reuniao ${sfx}`,
      })
      .expect(201);
    expect(criado.body.meeting?.id).toBeTruthy();
    const meetingId = criado.body.meeting.id as string;
    criados.meetings.push(meetingId);
    if (criado.body.anchorTaskId) {
      criados.tasks.push(criado.body.anchorTaskId as string);
    }

    const um = await request(app.getHttpServer())
      .get(`/api/painel/reunioes/${meetingId}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.meeting.id).toBe(meetingId);

    await request(app.getHttpServer())
      .post(`/api/painel/reunioes/${meetingId}/cancelar`)
      .set("Cookie", cookie)
      .expect(200);
  });
});
