/**
 * Contrato Next ↔ Nest do domínio projetos (PR 8.x).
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
import { SERVICE_TYPES } from "@backend/lib/projetos/config";
import { AppModule } from "../app.module";
import { grantAgencyMembership } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-projetos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const criados = { users: [] as string[], projects: [] as string[] };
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
  if (criados.projects.length) {
    await prisma.projectDocument.deleteMany({
      where: { projectId: { in: criados.projects } },
    });
    await prisma.project.deleteMany({
      where: { id: { in: criados.projects.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-projetos.test`,
      password: "x",
      name: "Pessoa Projetos",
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

describe("Nest projetos — autenticação", () => {
  it.each([
    ["get", "/api/painel/projetos"],
    ["post", "/api/painel/projetos"],
    ["get", "/api/painel/projetos/modelos"],
    ["post", "/api/painel/projetos/modelos"],
    ["delete", "/api/painel/projetos/modelos/inexistente"],
    ["get", "/api/painel/projetos/inexistente"],
    ["patch", "/api/painel/projetos/inexistente"],
    ["delete", "/api/painel/projetos/inexistente"],
    ["patch", "/api/painel/projetos/inexistente/mover"],
    ["get", "/api/painel/projetos/inexistente/documentos"],
    ["post", "/api/painel/projetos/inexistente/documentos"],
    ["get", "/api/painel/projetos/inexistente/pdf"],
    ["get", "/api/painel/projetos/inexistente/docx/doc"],
    ["get", "/api/painel/projetos/documentos/inexistente/download"],
    ["delete", "/api/painel/projetos/documentos/inexistente"],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});

describe("Nest projetos — contrato com o Next", () => {
  it("lista: board, tabela, arquivo e modelos", async () => {
    const { cookie } = await pessoa();
    const http = app.getHttpServer();

    const board = await request(http)
      .get("/api/painel/projetos")
      .set("Cookie", cookie)
      .expect(200);
    expect(board.body.board).toBeTruthy();

    const tabela = await request(http)
      .get("/api/painel/projetos?view=table")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(tabela.body.projects)).toBe(true);

    const arquivo = await request(http)
      .get("/api/painel/projetos?view=archive")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(arquivo.body.groups)).toBe(true);

    const modelos = await request(http)
      .get("/api/painel/projetos/modelos")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(modelos.body.templates)).toBe(true);
  });

  it("rejeita corpo inválido (400) e projeto inexistente (404)", async () => {
    const { cookie } = await pessoa();
    const http = app.getHttpServer();

    const ruim = await request(http)
      .post("/api/painel/projetos")
      .set("Cookie", cookie)
      .send({})
      .expect(400);
    expect(ruim.body.error).toBe("Dados inválidos.");

    await request(http)
      .get(`/api/painel/projetos/${randomUUID()}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("cria, lê, anexa/baixa documento, apaga (soft delete)", async () => {
    const { cookie } = await pessoa();
    const http = app.getHttpServer();

    const criado = await request(http)
      .post("/api/painel/projetos")
      .set("Cookie", cookie)
      .send({
        title: `Projeto Nest ${sfx}`,
        serviceType: SERVICE_TYPES[0].id,
      })
      .expect(201);
    const id = criado.body.project.id as string;
    expect(id).toBeTruthy();
    criados.projects.push(id);

    const um = await request(http)
      .get(`/api/painel/projetos/${id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.project.id).toBe(id);

    const doc = await request(http)
      .post(`/api/painel/projetos/${id}/documentos`)
      .set("Cookie", cookie)
      .field("kind", "anexo")
      .attach("file", Buffer.from(`conteudo-${sfx}`), "nota.txt")
      .expect(201);
    expect(doc.body.document?.id).toBeTruthy();

    const lista = await request(http)
      .get(`/api/painel/projetos/${id}/documentos`)
      .set("Cookie", cookie)
      .expect(200);
    expect(lista.body.documents).toHaveLength(1);

    const dl = await request(http)
      .get(
        `/api/painel/projetos/documentos/${doc.body.document.id as string}/download`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(dl.headers["content-disposition"]).toMatch(/^attachment;/);

    // SEC-008: o MIME declarado no upload não pode virar página na origem.
    const html = await request(http)
      .post(`/api/painel/projetos/${id}/documentos`)
      .set("Cookie", cookie)
      .field("kind", "anexo")
      .attach("file", Buffer.from("<script>1</script>"), {
        filename: "x.html",
        contentType: "text/html",
      })
      .expect(201);
    const dlHtml = await request(http)
      .get(
        `/api/painel/projetos/documentos/${html.body.document.id as string}/download`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(dlHtml.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(dlHtml.headers["content-type"]).toMatch(
      /^application\/octet-stream/,
    );
    expect(dlHtml.headers["x-content-type-options"]).toBe("nosniff");
    await request(http)
      .delete(
        `/api/painel/projetos/documentos/${html.body.document.id as string}`,
      )
      .set("Cookie", cookie)
      .expect(200);

    // PDF confirmado pelos bytes continua abrindo no "Ver".
    const pdf = await request(http)
      .post(`/api/painel/projetos/${id}/documentos`)
      .set("Cookie", cookie)
      .field("kind", "anexo")
      .attach("file", Buffer.from("%PDF-1.7 conteudo"), {
        filename: "conta.pdf",
        contentType: "application/pdf",
      })
      .expect(201);
    const dlPdf = await request(http)
      .get(
        `/api/painel/projetos/documentos/${pdf.body.document.id as string}/download`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(dlPdf.headers["content-disposition"]).toMatch(/^inline;/);
    expect(dlPdf.headers["content-type"]).toMatch(/^application\/pdf/);
    await request(http)
      .delete(
        `/api/painel/projetos/documentos/${pdf.body.document.id as string}`,
      )
      .set("Cookie", cookie)
      .expect(200);

    await request(http)
      .delete(
        `/api/painel/projetos/documentos/${doc.body.document.id as string}`,
      )
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });

    await request(http)
      .delete(`/api/painel/projetos/${id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
    await request(http)
      .get(`/api/painel/projetos/${id}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("modelo .docx: rejeita arquivo que não é .docx (415)", async () => {
    const { cookie } = await pessoa();
    await request(app.getHttpServer())
      .post("/api/painel/projetos/modelos")
      .set("Cookie", cookie)
      .field("docId", "anexo_e")
      .attach("file", Buffer.from("x"), "modelo.txt")
      .expect(415);
  });
});
