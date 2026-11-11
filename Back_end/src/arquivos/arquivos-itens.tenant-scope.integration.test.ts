/**
 * Arquivos pelo núcleo, liberados a tenant SaaS (Feature-017.4b) — contrato
 * Nest real com volume temporário: pasta por tenant, IDOR no download, caminho
 * forjado, cabeçalhos seguros e cota de armazenamento (`storageMb`).
 *
 *   npx vitest run Back_end/src/arquivos/arquivos-itens.tenant-scope.integration.test.ts
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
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
import "../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-arquivos-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const uploadOriginal = process.env.UPLOAD_DIR;
const AGENCIA = "leadforge";
const BASE = "/api/painel/arquivos/itens";
const RUN = `ar${Date.now()}`;
const MB = 1024 * 1024;

let app: INestApplication;
let volume = "";
const userIds: string[] = [];
const tenantIds: string[] = [];
let tetoMb = 100;
let escrita = true;

beforeEach(() => {
  tetoMb = 100;
  escrita = true;
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) =>
      resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-de-teste",
          productKey,
          limitsApproved: true,
          packages: {
            free: [
              {
                key: "flow.crm",
                features: ["deal"],
                write: escrita,
                limits: { storageMb: tetoMb },
              },
            ],
            plus: [],
            premium: [],
          },
          promotion: null,
        },
        promotion: null,
        paidPackage: null,
        addons: [],
        usage: {},
        now: opts.now,
      }),
  );
});

afterEach(() => {
  if (modoOriginal === undefined) delete process.env.SAAS_ENTITLEMENTS_MODE;
  else process.env.SAAS_ENTITLEMENTS_MODE = modoOriginal;
});

async function cookie(userId: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}; lf_space=marketing`;
}

async function tenant(rotulo: string) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  await prisma.saasOrganization.create({
    data: { name: `org ${id}`, tenantId: id },
  });
  return id;
}

async function pessoa(rotulo: string, tenantId: string, role = "owner") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}-${rotulo}.test`,
      password: "x",
      name: `${RUN} ${rotulo}`,
      role: "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  return { id: user.id, cookie: await cookie(user.id) };
}

const http = () => request(app.getHttpServer());
const enviar = (c: string, nome: string, bytes: Buffer, tipo = "text/plain") =>
  http().post(BASE).set("Cookie", c).attach("file", bytes, {
    filename: nome,
    contentType: tipo,
  });

async function arquivosNoDisco(tenantId: string): Promise<string[]> {
  const dir = path.join(volume, "tenants", tenantId, "arquivos", "marketing");
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

beforeAll(async () => {
  volume = await fs.mkdtemp(path.join(os.tmpdir(), "arquivos-saas-"));
  process.env.UPLOAD_DIR = volume;
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  if (uploadOriginal === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = uploadOriginal;
  await fs.rm(volume, { recursive: true, force: true });
  await prisma.spaceFile.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}, 60_000);

describe("arquivos × tenant SaaS (017.4b)", () => {
  it("o arquivo vai para a pasta do tenant; B e a agência não o veem nem baixam", async () => {
    const ta = await tenant("a");
    const a = await pessoa("a", ta);
    const b = await pessoa("b", await tenant("b"));
    const ag = await pessoa("ag", AGENCIA, "member");

    const res = await enviar(
      a.cookie,
      "nota.txt",
      Buffer.from("conteudo de A"),
    ).expect(201);
    const id = res.body.file.id as string;
    const linha = await prisma.spaceFile.findUniqueOrThrow({ where: { id } });
    expect(linha.tenantId).toBe(ta);
    expect(linha.filePath.startsWith(`tenants/${ta}/arquivos/marketing/`)).toBe(
      true,
    );
    expect(await arquivosNoDisco(ta)).toHaveLength(1);
    // Nada na pasta legada da agência.
    await expect(fs.readdir(path.join(volume, "arquivos"))).rejects.toThrow();

    const lista = async (c: string) =>
      (
        (await http().get(BASE).set("Cookie", c).expect(200)).body.files as {
          id: string;
        }[]
      ).map((f) => f.id);
    expect(await lista(a.cookie)).toContain(id);
    expect(await lista(b.cookie)).not.toContain(id);

    expect(
      (await http().get(`${BASE}/${id}/download`).set("Cookie", b.cookie))
        .status,
    ).toBe(404);
    // Nem a rota de download da agência alcança o arquivo de A.
    expect(
      (
        await http()
          .get(`/api/painel/arquivos/files/${id}/download`)
          .set("Cookie", ag.cookie)
      ).status,
    ).toBe(404);
    const proprio = await http()
      .get(`${BASE}/${id}/download`)
      .set("Cookie", a.cookie)
      .expect(200);
    expect(proprio.text).toBe("conteudo de A");
  });

  it("download seguro: tipo pela extensão (não pelo declarado), nosniff e CSP", async () => {
    const a = await pessoa("a2", await tenant("a2"));
    // O navegador "declara" HTML; o arquivo é um .txt.
    const id = (
      await enviar(
        a.cookie,
        "pagina.txt",
        Buffer.from("<script>alert(1)</script>"),
        "text/html",
      ).expect(201)
    ).body.file.id;
    const res = await http()
      .get(`${BASE}/${id}/download`)
      .set("Cookie", a.cookie)
      .expect(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.headers["content-type"]).not.toContain("html");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["content-security-policy"]).toContain("sandbox");
  });

  it("download devolve exatamente os bytes enviados (binário, 256 valores)", async () => {
    const a = await pessoa("a2b", await tenant("a2b"));
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const id = (await enviar(a.cookie, "dados.bin", bytes).expect(201)).body
      .file.id;
    const res = await http()
      .get(`${BASE}/${id}/download`)
      .set("Cookie", a.cookie)
      .buffer(true)
      .parse((r, done) => {
        const partes: Buffer[] = [];
        r.on("data", (c: Buffer) => partes.push(c));
        r.on("end", () => done(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect(Buffer.compare(res.body as Buffer, bytes)).toBe(0);
    expect(res.headers["content-length"]).toBe(String(bytes.length));
    expect(res.headers["content-type"]).toContain("application/octet-stream");
  });

  it("caminho forjado na linha (outro tenant ou fora do volume) nunca é lido", async () => {
    const ta = await tenant("a3");
    const tb = await tenant("b3");
    const a = await pessoa("a3", ta);
    const b = await pessoa("b3", tb);
    const idB = (
      await enviar(
        b.cookie,
        "segredo-b.txt",
        Buffer.from("SEGREDO DE B"),
      ).expect(201)
    ).body.file.id;
    const caminhoB = (
      await prisma.spaceFile.findUniqueOrThrow({ where: { id: idB } })
    ).filePath;

    const idA = (await enviar(a.cookie, "a.txt", Buffer.from("a")).expect(201))
      .body.file.id;
    for (const forjado of [
      caminhoB,
      "../../etc/passwd",
      "arquivos/marketing/qualquer.txt",
    ]) {
      await prisma.spaceFile.update({
        where: { id: idA },
        data: { filePath: forjado },
      });
      const res = await http()
        .get(`${BASE}/${idA}/download`)
        .set("Cookie", a.cookie);
      expect(res.status, forjado).toBe(404);
      expect(res.text).not.toContain("SEGREDO DE B");
    }
  });

  it("arquivo sumido do volume dá 404 claro, não 500", async () => {
    const ta = await tenant("a4");
    const a = await pessoa("a4", ta);
    const id = (
      await enviar(a.cookie, "some.txt", Buffer.from("x")).expect(201)
    ).body.file.id;
    const linha = await prisma.spaceFile.findUniqueOrThrow({ where: { id } });
    await fs.unlink(path.join(volume, linha.filePath));
    const res = await http()
      .get(`${BASE}/${id}/download`)
      .set("Cookie", a.cookie);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).toMatch(/dispon/);
    expect(JSON.stringify(res.body)).not.toContain(volume);
  });

  it("excluir remove a linha e o arquivo físico; B não exclui o de A", async () => {
    const ta = await tenant("a5");
    const a = await pessoa("a5", ta);
    const b = await pessoa("b5", await tenant("b5"));
    const id = (await enviar(a.cookie, "del.txt", Buffer.from("x")).expect(201))
      .body.file.id;
    expect(
      (await http().delete(`${BASE}/${id}`).set("Cookie", b.cookie)).status,
    ).toBe(404);
    expect(await arquivosNoDisco(ta)).toHaveLength(1);
    await http().delete(`${BASE}/${id}`).set("Cookie", a.cookie).expect(200);
    expect(await prisma.spaceFile.count({ where: { id } })).toBe(0);
    expect(await arquivosNoDisco(ta)).toHaveLength(0);
  });

  it("arquivo vazio é 400 e nada é gravado", async () => {
    const ta = await tenant("a6");
    const a = await pessoa("a6", ta);
    const res = await http().post(BASE).set("Cookie", a.cookie).send({});
    expect(res.status).toBe(400);
    expect(await prisma.spaceFile.count({ where: { tenantId: ta } })).toBe(0);
  });
});

describe("cota de armazenamento (storageMb)", () => {
  it("enforce: no teto devolve 409 sem gravar nem sobrar arquivo; excluir libera e volta a caber", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    tetoMb = 2;
    const ta = await tenant("q1");
    const a = await pessoa("q1", ta);
    const mb = Buffer.alloc(MB, 1);

    const primeiro = (
      await enviar(a.cookie, "1.bin", mb, "application/octet-stream").expect(
        201,
      )
    ).body.file.id;
    await enviar(a.cookie, "2.bin", mb, "application/octet-stream").expect(201);
    const terceiro = await enviar(
      a.cookie,
      "3.bin",
      mb,
      "application/octet-stream",
    );
    expect(terceiro.status).toBe(409);
    expect(terceiro.body.code).toBe("PLAN_LIMIT");
    expect(await prisma.spaceFile.count({ where: { tenantId: ta } })).toBe(2);
    expect(await arquivosNoDisco(ta)).toHaveLength(2);

    await http()
      .delete(`${BASE}/${primeiro}`)
      .set("Cookie", a.cookie)
      .expect(200);
    await enviar(a.cookie, "4.bin", mb, "application/octet-stream").expect(201);
    expect(await arquivosNoDisco(ta)).toHaveLength(2);
  });

  it("enforce: 6 envios simultâneos num teto de 2 MB deixam passar só dois", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    tetoMb = 2;
    const ta = await tenant("q2");
    const a = await pessoa("q2", ta);
    const mb = Buffer.alloc(MB, 2);
    const resultados = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((n) =>
        enviar(a.cookie, `${n}.bin`, mb, "application/octet-stream"),
      ),
    );
    expect(resultados.map((r) => r.status).sort()).toEqual([
      201, 201, 409, 409, 409, 409,
    ]);
    expect(await prisma.spaceFile.count({ where: { tenantId: ta } })).toBe(2);
    expect(await arquivosNoDisco(ta)).toHaveLength(2);
  });

  it("enforce em só leitura: enviar é 409, ler e excluir continuam (D42)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("q3");
    const a = await pessoa("q3", ta);
    const id = (
      await enviar(a.cookie, "antes.txt", Buffer.from("x")).expect(201)
    ).body.file.id;
    escrita = false;
    const novo = await enviar(a.cookie, "depois.txt", Buffer.from("y"));
    expect(novo.status).toBe(409);
    expect(novo.body.code).toBe("PLAN_READ_ONLY");
    expect(await arquivosNoDisco(ta)).toHaveLength(1);
    await http()
      .get(`${BASE}/${id}/download`)
      .set("Cookie", a.cookie)
      .expect(200);
    await http().delete(`${BASE}/${id}`).set("Cookie", a.cookie).expect(200);
  });

  it("shadow (padrão): passa do teto, grava e não bloqueia", async () => {
    delete process.env.SAAS_ENTITLEMENTS_MODE;
    tetoMb = 1;
    const ta = await tenant("q4");
    const a = await pessoa("q4", ta);
    const mb = Buffer.alloc(MB, 3);
    await enviar(a.cookie, "1.bin", mb, "application/octet-stream").expect(201);
    await enviar(a.cookie, "2.bin", mb, "application/octet-stream").expect(201);
    expect(await prisma.spaceFile.count({ where: { tenantId: ta } })).toBe(2);
  });
});
