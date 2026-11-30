/**
 * Contrato Nest da gestão de anúncios do SaaS (Feature-019.6): só o Master
 * cria, edita e apaga; edição parcial preserva o resto; soft delete.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-announcements/saas-announcements.contract.integration.test.ts --maxWorkers=1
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

const SEGREDO = "segredo-contrato-anuncios-somente-local";
const URL = "/api/painel/saas/anuncios";
const RUN = `ad${Date.now()}`;
const segredoOriginal = process.env.AUTH_SECRET;

let app: INestApplication;
let masterCookie = "";
const userIds: string[] = [];
const created: string[] = [];

const http = () => request(app.getHttpServer());

async function pessoa(role: "admin" | "colaborador", master = false) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@anuncios-painel.test`,
      password: "x",
      name: `Pessoa ${role}`,
      role,
      kind: "HUMAN",
      spaces: ["marketing"],
      isMasterAdmin: master,
      twoFactorEnabled: master,
    },
  });
  userIds.push(user.id);
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return {
    id: user.id,
    cookie: `authjs.session-token=${valor}; lf_space=marketing`,
  };
}

const valido = (over: object = {}) => ({
  format: "CORNER",
  title: `${RUN} Black Friday`,
  body: "20% no Plus até domingo.",
  packages: ["free"],
  priority: 5,
  ...over,
});

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  await prisma.saasAnnouncement.deleteMany({});
  masterCookie = (await pessoa("admin", true)).cookie;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma.saasAnnouncement.deleteMany({ where: { id: { in: created } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  process.env.AUTH_SECRET = segredoOriginal;
}, 60_000);

async function criar(over: object = {}) {
  const res = await http()
    .post(URL)
    .set("Cookie", masterCookie)
    .send(valido(over))
    .expect(201);
  created.push(res.body.id);
  return res.body as {
    id: string;
    status: string;
    packages: string[];
    priority: number;
    kind: string;
    deletedAt?: unknown;
  };
}

describe("Nest saas — anúncios (019.6)", () => {
  it("só o Master: anônimo 401, colaborador e admin comum 403, e nada é gravado", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      const get = await http()
        .get(URL)
        .set("Cookie", cookie ?? "");
      expect(get.status).toBe(esperado);
      const post = await http()
        .post(URL)
        .set("Cookie", cookie ?? "")
        .send(valido());
      expect(post.status).toBe(esperado);
      const patch = await http()
        .patch(`${URL}/${"c".repeat(25)}`)
        .set("Cookie", cookie ?? "")
        .send({ status: "ACTIVE" });
      expect(patch.status).toBe(esperado);
      const del = await http()
        .delete(`${URL}/${"c".repeat(25)}`)
        .set("Cookie", cookie ?? "");
      expect(del.status).toBe(esperado);
    }
    expect(await prisma.saasAnnouncement.count()).toBe(0);
  });

  it("cria como rascunho, no dono da agência, com o autor", async () => {
    const row = await criar();
    expect(row).toMatchObject({ status: "DRAFT", kind: "PROMO", priority: 5 });
    const db = await prisma.saasAnnouncement.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(db).toMatchObject({ tenantId: "leadforge", space: "marketing" });
    expect(db.createdById).toBeTruthy();
  });

  it("não aceita dono, autor nem campo desconhecido no corpo", async () => {
    const antes = await prisma.saasAnnouncement.count();
    for (const extra of [
      { tenantId: "outro" },
      { space: "solar" },
      { createdById: "x" },
      { deletedAt: null },
      { format: "POPUP" },
      { linkUrl: "http://a.com", linkLabel: "Ver" },
      { linkUrl: "https://a.com" },
    ]) {
      const res = await http()
        .post(URL)
        .set("Cookie", masterCookie)
        .send(valido(extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(await prisma.saasAnnouncement.count()).toBe(antes);
  });

  it("edição parcial preserva o resto: pausar não reseta tipo, pacotes nem prioridade", async () => {
    const row = await criar({ kind: "NEWS", packages: ["plus"], priority: 42 });
    const res = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({ status: "ACTIVE" })
      .expect(200);
    expect(res.body).toMatchObject({
      status: "ACTIVE",
      kind: "NEWS",
      packages: ["plus"],
      priority: 42,
    });
  });

  it("edição revalida o resultado inteiro (janela e link)", async () => {
    const row = await criar({
      startsAt: "2026-11-01T00:00:00.000Z",
      endsAt: "2026-12-01T00:00:00.000Z",
    });
    const invertida = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({ endsAt: "2026-10-01T00:00:00.000Z" });
    expect(invertida.status).toBe(400);
    const semTexto = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({ linkUrl: "https://a.com" });
    expect(semTexto.status).toBe(400);
    const vazio = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({});
    expect(vazio.status).toBe(400);
  });

  it("apagar é soft delete: some da lista, o registro fica e não edita mais", async () => {
    const row = await criar();
    await http()
      .delete(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .expect(204);
    const db = await prisma.saasAnnouncement.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(db.deletedAt).not.toBeNull();
    const lista = await http().get(URL).set("Cookie", masterCookie).expect(200);
    expect(lista.body.items.map((i: { id: string }) => i.id)).not.toContain(
      row.id,
    );
    const edit = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({ title: "depois de apagar" });
    expect(edit.status).toBe(404);
    const again = await http()
      .delete(`${URL}/${row.id}`)
      .set("Cookie", masterCookie);
    expect(again.status).toBe(404);
  });

  it("id malformado ou inexistente é 404", async () => {
    for (const id of ["x", "c".repeat(25)]) {
      const res = await http()
        .patch(`${URL}/${id}`)
        .set("Cookie", masterCookie)
        .send({ status: "ACTIVE" });
      expect(res.status, id).toBe(404);
    }
  });
});

describe("Nest saas — manutenção programada (Feature-064)", () => {
  const M = `${URL}/manutencao`;
  const futuro = (horas: number) =>
    new Date(Date.now() + horas * 3_600_000).toISOString();
  const aviso = (over: object = {}) => ({
    active: true,
    target: "erp_juridico",
    title: `${RUN} Manutenção`,
    body: "Fora do ar por 1 hora.",
    maintenanceStartsAt: futuro(10),
    maintenanceEndsAt: futuro(11),
    expiresAt: futuro(24),
    ...over,
  });

  async function criarAviso(over: object = {}) {
    const res = await http()
      .post(M)
      .set("Cookie", masterCookie)
      .send(aviso(over))
      .expect(201);
    created.push(res.body.id);
    return res.body as { id: string; active: boolean; publishedAt: string };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("só o Master: anônimo 401, colaborador e admin comum 403, e nada é gravado", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    const antes = await prisma.saasAnnouncement.count({
      where: { kind: "MAINTENANCE" },
    });
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      const c = cookie ?? "";
      expect((await http().get(M).set("Cookie", c)).status).toBe(esperado);
      expect((await http().post(M).set("Cookie", c).send(aviso())).status).toBe(
        esperado,
      );
      expect(
        (
          await http()
            .patch(`${M}/${"c".repeat(25)}`)
            .set("Cookie", c)
            .send({ active: false })
        ).status,
      ).toBe(esperado);
      expect(
        (
          await http()
            .post(`${M}/${"c".repeat(25)}/ativo`)
            .set("Cookie", c)
            .send({ active: true })
        ).status,
      ).toBe(esperado);
    }
    expect(
      await prisma.saasAnnouncement.count({ where: { kind: "MAINTENANCE" } }),
    ).toBe(antes);
  });

  it("cria ativo, liga e desliga pelo mesmo id, e recusa corpo inválido", async () => {
    const row = await criarAviso();
    expect(row.active).toBe(true);
    const off = await http()
      .post(`${M}/${row.id}/ativo`)
      .set("Cookie", masterCookie)
      .send({ active: false })
      .expect(200);
    expect(off.body).toMatchObject({ id: row.id, active: false });
    const on = await http()
      .post(`${M}/${row.id}/ativo`)
      .set("Cookie", masterCookie)
      .send({ active: true })
      .expect(200);
    expect(on.body).toMatchObject({
      id: row.id,
      active: true,
      publishedAt: row.publishedAt,
    });
    for (const extra of [
      { tenantId: "outro" },
      { status: "ACTIVE" },
      { target: "leadforge_flow" },
      { bodyHtml: "<b>x</b>" },
    ]) {
      const res = await http()
        .post(M)
        .set("Cookie", masterCookie)
        .send(aviso(extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    const lixo = await http()
      .post(`${M}/${row.id}/ativo`)
      .set("Cookie", masterCookie)
      .send({ active: "sim" });
    expect(lixo.status).toBe(400);
  });

  it("a rota genérica de anúncios não edita o aviso de manutenção (404)", async () => {
    const row = await criarAviso();
    const res = await http()
      .patch(`${URL}/${row.id}`)
      .set("Cookie", masterCookie)
      .send({ status: "PAUSED" });
    expect(res.status).toBe(404);
  });

  it("lista com os números do LegisPro; ponte fora do ar devolve a lista sem números", async () => {
    const row = await criarAviso();
    vi.stubEnv("LEGISPRO_BRIDGE_URL", "https://legispro.test");
    vi.stubEnv("LEGISPRO_PLATFORM_SECRET", "segredo-ponte-teste-0123456789");
    const fetchMock = vi.fn<(url: string | URL | Request) => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            items: [{ id: row.id, reached: 8, acknowledged: 5 }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ok = await http().get(M).set("Cookie", masterCookie).expect(200);
    expect(ok.body.reachAvailable).toBe(true);
    const item = ok.body.items.find((i: { id: string }) => i.id === row.id);
    expect(item.reach).toEqual({ reached: 8, acknowledged: 5, pending: 3 });
    const chamada = String(fetchMock.mock.calls[0]?.[0]);
    expect(chamada).toContain("/api/platform/comunicacao/recibos?ids=");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );
    const fora = await http().get(M).set("Cookie", masterCookie).expect(200);
    expect(fora.body.reachAvailable).toBe(false);
    expect(
      fora.body.items.find((i: { id: string }) => i.id === row.id).reach,
    ).toBeNull();
  });
});
