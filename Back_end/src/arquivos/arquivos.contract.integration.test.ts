/**
 * Contrato Next ↔ Nest do domínio arquivos (PR 7.3).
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

const SEGREDO = "segredo-contrato-arquivos-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const criados = { users: [] as string[], files: [] as string[] };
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
  if (criados.files.length) {
    await prisma.spaceFile.deleteMany({
      where: { id: { in: criados.files.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-arquivos.test`,
      password: "x",
      name: "Pessoa Arquivos",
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

describe("Nest arquivos", () => {
  it("sem credencial: 401", async () => {
    const r = await request(app.getHttpServer()).get("/api/painel/arquivos");
    expect(r.status).toBe(401);
  });

  it("lista / upload / download / delete", async () => {
    const { cookie } = await pessoa();
    const lista = await request(app.getHttpServer())
      .get("/api/painel/arquivos")
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(lista.body.files)).toBe(true);
    expect(Array.isArray(lista.body.reports)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post("/api/painel/arquivos")
      .set("Cookie", cookie)
      .attach("file", Buffer.from(`conteudo-${sfx}`), "nota.txt")
      .expect(201);
    expect(criado.body.file.fileName).toBeTruthy();
    criados.files.push(criado.body.file.id);

    const dl = await request(app.getHttpServer())
      .get(`/api/painel/arquivos/files/${criado.body.file.id}/download`)
      .set("Cookie", cookie)
      .expect(200);
    expect(dl.headers["content-disposition"]).toMatch(/attachment/);

    await request(app.getHttpServer())
      .delete(`/api/painel/arquivos/files/${criado.body.file.id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });
  });

  // SEC-014: o tipo servido vem da extensão, nunca do `mimeType` do upload.
  it("download seguro: bytes iguais, tipo pela extensão, nosniff e CSP", async () => {
    const { cookie } = await pessoa();
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const criado = await request(app.getHttpServer())
      .post("/api/painel/arquivos")
      .set("Cookie", cookie)
      .attach("file", bytes, {
        filename: "pagina.txt",
        contentType: "text/html",
      })
      .expect(201);
    criados.files.push(criado.body.file.id);

    const dl = await request(app.getHttpServer())
      .get(`/api/painel/arquivos/files/${criado.body.file.id}/download`)
      .set("Cookie", cookie)
      .buffer(true)
      .parse((res, done) => {
        const partes: Buffer[] = [];
        res.on("data", (c: Buffer) => partes.push(c));
        res.on("end", () => done(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect(Buffer.compare(dl.body as Buffer, bytes)).toBe(0);
    expect(dl.headers["content-type"]).toContain("text/plain");
    expect(dl.headers["content-type"]).not.toContain("html");
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
    expect(dl.headers["content-security-policy"]).toContain("sandbox");
    expect(dl.headers["content-disposition"]).toMatch(/^attachment;/);
  });

  it("linha com caminho forjado (outro tenant ou `..`) nunca é lida", async () => {
    const { cookie } = await pessoa();
    for (const filePath of [
      "tenants/outro-tenant/arquivos/solar/segredo.txt",
      `arquivos/${SPACE}/../../tenants/x/a.txt`,
      "arquivos/outro-espaco/a.txt",
    ]) {
      const linha = await prisma.spaceFile.create({
        data: {
          tenantId: "leadforge",
          space: SPACE,
          title: "forjado",
          fileName: "a.txt",
          filePath,
          mimeType: "text/plain",
          size: 1,
        },
      });
      criados.files.push(linha.id);
      await request(app.getHttpServer())
        .get(`/api/painel/arquivos/files/${linha.id}/download`)
        .set("Cookie", cookie)
        .expect(404);
    }
  });
});
