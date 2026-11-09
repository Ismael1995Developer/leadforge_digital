/**
 * Contrato Next ↔ Nest do domínio clientes (fase 8): 401 em toda rota
 * protegida + fumaça mínima (lista, CRUD, ordem das rotas estáticas, admin-only,
 * validação Zod, multipart, 404).
 *
 *   npx vitest run Back_end/src/clientes/clientes.contract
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
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "../app.module";
import { configurarHttp } from "../http-config";
import { grantAgencyMembership } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-clientes-somente-local";
const SPACE = "solar";
const BASE = "/api/painel/clientes";
const sfx = randomUUID().slice(0, 8);
const criados = { users: [] as string[], clients: [] as string[] };
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const nest = modulo.createNestApplication<NestExpressApplication>({
    logger: false,
  });
  configurarHttp(nest);
  app = nest;
  await app.init();
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

afterEach(async () => {
  if (criados.clients.length) {
    await prisma.client.deleteMany({
      where: { id: { in: criados.clients.splice(0) } },
    });
  }
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
});

async function pessoa(role: "admin" | "colaborador" = "colaborador") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-clientes.test`,
      password: "x",
      name: `Pessoa Clientes ${sfx}`,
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

describe("Nest clientes — sem credencial: 401", () => {
  const rotas: Array<["get" | "post" | "put" | "patch" | "delete", string]> = [
    ["get", BASE],
    ["post", BASE],
    ["get", `${BASE}/x`],
    ["patch", `${BASE}/x`],
    ["delete", `${BASE}/x`],
    ["post", `${BASE}/x/bloqueio`],
    ["get", `${BASE}/x/comercial`],
    ["get", `${BASE}/x/recorrencia`],
    ["get", `${BASE}/x/publicacoes`],
    ["post", `${BASE}/x/case-imagem`],
    ["delete", `${BASE}/x/case-imagem`],
    ["get", `${BASE}/x/marca`],
    ["put", `${BASE}/x/marca`],
    ["delete", `${BASE}/x/marca`],
    ["get", `${BASE}/x/documentos`],
    ["get", `${BASE}/x/documentos/d/download`],
    ["get", `${BASE}/x/integracoes`],
    ["put", `${BASE}/x/integracoes`],
    ["post", `${BASE}/x/integracoes`],
    ["delete", `${BASE}/x/integracoes`],
    ["get", `${BASE}/x/bolten`],
    ["get", `${BASE}/x/bolten/projects`],
    ["post", `${BASE}/x/bolten/link`],
    ["delete", `${BASE}/x/bolten/link`],
    ["get", `${BASE}/x/postiz`],
    ["put", `${BASE}/x/postiz`],
    ["put", `${BASE}/x/postiz/canais`],
    ["get", `${BASE}/x/calendario`],
    ["post", `${BASE}/x/calendario`],
    ["post", `${BASE}/x/calendario/gerar-texto`],
    ["get", `${BASE}/x/calendario/planejamento`],
    ["post", `${BASE}/x/calendario/planejamento/confirmar`],
    ["post", `${BASE}/x/calendario/planejamento/gerar`],
    ["post", `${BASE}/x/calendario/planejamento/gerar-manual`],
    ["get", `${BASE}/x/calendario/planejamento/p`],
    ["post", `${BASE}/x/calendario/planejamento/p/documento`],
    ["get", `${BASE}/x/calendario/planejamento/p/documento/logo-status`],
    ["patch", `${BASE}/x/calendario/p`],
    ["delete", `${BASE}/x/calendario/p`],
    ["post", `${BASE}/x/calendario/p/publicar`],
    ["post", `${BASE}/x/calendario/p/midia`],
    ["get", `${BASE}/x/calendario/p/midia/m`],
    ["delete", `${BASE}/x/calendario/p/midia/m`],
  ];

  it.each(rotas)("%s %s", async (metodo, caminho) => {
    const r = await request(app.getHttpServer())[metodo](caminho);
    expect(r.status).toBe(401);
  });

  // Bug-005: logo em data URI de ~200 kb batia no limite padrão de 100 kb e
  // voltava 500 antes de chegar à rota. O 401 prova que o corpo foi lido.
  it("PUT marca com logo de ~200 kb chega à rota (401, não 413/500)", async () => {
    const logoData = `data:image/png;base64,${"A".repeat(200 * 1024)}`;
    const r = await request(app.getHttpServer())
      .put(`${BASE}/x/marca`)
      .send({ logoData });
    expect(r.status).toBe(401);
  });
});

describe("Nest clientes — fumaça", () => {
  // Primeira chamada autenticada: aquece Prisma/módulos (partida a frio).
  it("lista (modo leve ?all=1) com sessão", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get(`${BASE}?all=1`)
      .set("Cookie", cookie)
      .expect(200);
    expect(Array.isArray(r.body.clients)).toBe(true);
  }, 30_000);

  it("cria / lê / edita / apaga (soft) um cliente e valida o corpo", async () => {
    const { cookie } = await pessoa();

    const invalido = await request(app.getHttpServer())
      .post(BASE)
      .set("Cookie", cookie)
      .send({ companyName: "x" })
      .expect(400);
    expect(invalido.body.error).toBe("Dados inválidos.");
    expect(Array.isArray(invalido.body.issues)).toBe(true);

    const criado = await request(app.getHttpServer())
      .post(BASE)
      .set("Cookie", cookie)
      .send({ companyName: `Cliente Nest ${sfx}` })
      .expect(201);
    const id: string = criado.body.client.id;
    criados.clients.push(id);

    await request(app.getHttpServer())
      .get(`${BASE}/${id}`)
      .set("Cookie", cookie)
      .expect(200);

    const editado = await request(app.getHttpServer())
      .patch(`${BASE}/${id}`)
      .set("Cookie", cookie)
      .send({ segment: "Teste" })
      .expect(200);
    expect(editado.body.client.segment).toBe("Teste");

    await request(app.getHttpServer())
      .delete(`${BASE}/${id}`)
      .set("Cookie", cookie)
      .expect(200)
      .expect({ ok: true });

    await request(app.getHttpServer())
      .get(`${BASE}/${id}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("cliente inexistente: 404", async () => {
    const { cookie } = await pessoa();
    await request(app.getHttpServer())
      .get(`${BASE}/nao-existe-${sfx}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("estáticas aninhadas não viram :id/:postId", async () => {
    const { cookie } = await pessoa();
    // `planejamento` sem year/month: 400 do handler de planejamento — se
    // caísse em `:postId` seria outra resposta (PATCH/DELETE apenas).
    const r = await request(app.getHttpServer())
      .get(`${BASE}/x/calendario/planejamento`)
      .set("Cookie", cookie)
      .expect(400);
    expect(r.body.error).toBe("year e month obrigatórios");

    // `gerar-manual` valida o corpo antes de procurar o cliente.
    await request(app.getHttpServer())
      .post(`${BASE}/x/calendario/planejamento/gerar-manual`)
      .set("Cookie", cookie)
      .send({})
      .expect(400);
  });

  it("comercial: seção inválida vira 400 com 'Parâmetros inválidos.'", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get(`${BASE}/x/comercial?section=drop_table`)
      .set("Cookie", cookie)
      .expect(400);
    expect(r.body.error).toBe("Parâmetros inválidos.");
  });

  it("multipart: case-imagem sem arquivo é 400; com arquivo não-imagem é 400", async () => {
    const { cookie } = await pessoa();
    await request(app.getHttpServer())
      .post(`${BASE}/x/case-imagem`)
      .set("Cookie", cookie)
      .expect(400);

    const criado = await request(app.getHttpServer())
      .post(BASE)
      .set("Cookie", cookie)
      .send({ companyName: `Cliente Case ${sfx}` })
      .expect(201);
    criados.clients.push(criado.body.client.id);

    const r = await request(app.getHttpServer())
      .post(`${BASE}/${criado.body.client.id}/case-imagem`)
      .set("Cookie", cookie)
      .attach("file", Buffer.from("nao sou imagem"), {
        filename: "nota.txt",
        contentType: "text/plain",
      })
      .expect(400);
    expect(r.body.error).toBe("Envie uma imagem JPG, PNG ou WEBP.");
  });

  it("mídia/documento inexistente: 404", async () => {
    const { cookie } = await pessoa();
    await request(app.getHttpServer())
      .get(`${BASE}/x/calendario/p/midia/nao-existe-${sfx}`)
      .set("Cookie", cookie)
      .expect(404);
  });

  it("Bolten: rotas de escrita/lista de projetos exigem admin; status é aberto", async () => {
    const colab = await pessoa("colaborador");
    await request(app.getHttpServer())
      .get(`${BASE}/x/bolten/projects`)
      .set("Cookie", colab.cookie)
      .expect(403);
    await request(app.getHttpServer())
      .post(`${BASE}/x/bolten/link`)
      .set("Cookie", colab.cookie)
      .send({ projectId: "p" })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`${BASE}/x/bolten/link`)
      .set("Cookie", colab.cookie)
      .expect(403);
  });

  it("Postiz: configurar e escolher canal exigem admin", async () => {
    const colab = await pessoa("colaborador");
    await request(app.getHttpServer())
      .put(`${BASE}/x/postiz`)
      .set("Cookie", colab.cookie)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .put(`${BASE}/x/postiz/canais`)
      .set("Cookie", colab.cookie)
      .send({})
      .expect(403);

    // Admin passa do guard: corpo vazio cai na validação Zod (400), não 403.
    const admin = await pessoa("admin");
    await request(app.getHttpServer())
      .put(`${BASE}/x/postiz/canais`)
      .set("Cookie", admin.cookie)
      .send({})
      .expect(400);
  });
});
