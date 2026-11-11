/**
 * Contatos do CRM liberados a tenant SaaS (Feature-017.3b) — contrato Nest
 * real (AppModule + AuthGuard + sessão), A × B × agência.
 *
 *   npx vitest run Back_end/src/crm/crm-contatos.tenant-scope.integration.test.ts
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

const SEGREDO = "segredo-contatos-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const AGENCIA = "leadforge";
const BASE = "/api/painel/crm/contatos";
const RUN = `ct${Date.now()}`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
const clientIds: string[] = [];
let TA = "";
let TB = "";
let cookieA = "";
let cookieB = "";
let cookieAgencia = "";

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

async function pessoa(
  rotulo: string,
  vinculos: string[],
  kind: "HUMAN" | "AI" = "HUMAN",
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}-${rotulo}.test`,
      password: "x",
      name: `Pessoa ${rotulo}`,
      role: "colaborador",
      kind,
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  for (const tenantId of vinculos) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role: "member", active: true },
    });
  }
  return user.id;
}

const http = () => request(app.getHttpServer());
const contato = (nome: string, extra: object = {}) => ({
  name: `${RUN} ${nome}`,
  email: `${randomUUID()}@contato.test`,
  ...extra,
});

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
  TA = await tenant("a");
  TB = await tenant("b");
  cookieA = await cookie(await pessoa("a", [TA]));
  cookieB = await cookie(await pessoa("b", [TB]));
  cookieAgencia = await cookie(await pessoa("agencia", [AGENCIA]));
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  await prisma.crmContact.deleteMany({ where: { name: { startsWith: RUN } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.userApiKey.deleteMany({ where: { userId: { in: userIds } } });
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

describe("contatos × tenant SaaS (017.3b)", () => {
  it("A cria no próprio tenant; A vê, B e a agência não", async () => {
    const res = await http()
      .post(BASE)
      .set("Cookie", cookieA)
      .send(contato("de A"))
      .expect(201);
    const id = res.body.contact.id as string;
    const gravado = await prisma.crmContact.findUniqueOrThrow({
      where: { id },
    });
    expect(gravado.tenantId).toBe(TA);
    expect(gravado.space).toBe("marketing");

    const nomes = async (c: string) =>
      (
        (await http().get(`${BASE}?q=${RUN}`).set("Cookie", c).expect(200)).body
          .contacts as { id: string }[]
      ).map((x) => x.id);
    expect(await nomes(cookieA)).toContain(id);
    expect(await nomes(cookieB)).not.toContain(id);
    expect(await nomes(cookieAgencia)).not.toContain(id);
  });

  it("IDOR: B não lê, não edita e não exclui o contato de A (404), e nada muda", async () => {
    const res = await http()
      .post(BASE)
      .set("Cookie", cookieA)
      .send(contato("alvo"))
      .expect(201);
    const id = res.body.contact.id as string;

    expect(
      (await http().get(`${BASE}/${id}`).set("Cookie", cookieB)).status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/${id}`)
          .set("Cookie", cookieB)
          .send({ name: `${RUN} invadido` })
      ).status,
    ).toBe(404);
    expect(
      (await http().delete(`${BASE}/${id}`).set("Cookie", cookieB)).status,
    ).toBe(404);
    // A agência também não alcança dado de tenant SaaS pelo id.
    expect(
      (await http().get(`${BASE}/${id}`).set("Cookie", cookieAgencia)).status,
    ).toBe(404);

    const depois = await prisma.crmContact.findUniqueOrThrow({ where: { id } });
    expect(depois.name).toBe(`${RUN} alvo`);
    expect(depois.deletedAt).toBeNull();

    // O dono edita e exclui normalmente.
    await http()
      .patch(`${BASE}/${id}`)
      .set("Cookie", cookieA)
      .send({ name: `${RUN} editado` })
      .expect(200);
    await http().delete(`${BASE}/${id}`).set("Cookie", cookieA).expect(200);
    expect(
      (await prisma.crmContact.findUniqueOrThrow({ where: { id } })).deletedAt,
    ).not.toBeNull();
  });

  it("vínculo com cliente de outro tenant é recusado (400) e o nome da empresa não vaza", async () => {
    const alheio = await prisma.client.create({
      data: {
        tenantId: AGENCIA,
        space: "marketing",
        companyName: `${RUN} Empresa da Agência`,
      },
    });
    clientIds.push(alheio.id);

    const criar = await http()
      .post(BASE)
      .set("Cookie", cookieA)
      .send(contato("vinculo", { clientId: alheio.id }));
    expect(criar.status).toBe(400);
    expect(JSON.stringify(criar.body)).not.toContain("Empresa da Agência");

    const meu = await http()
      .post(BASE)
      .set("Cookie", cookieA)
      .send(contato("sem vinculo"))
      .expect(201);
    const editar = await http()
      .patch(`${BASE}/${meu.body.contact.id}`)
      .set("Cookie", cookieA)
      .send({ clientId: alheio.id });
    expect(editar.status).toBe(400);
    const gravado = await prisma.crmContact.findUniqueOrThrow({
      where: { id: meu.body.contact.id },
    });
    expect(gravado.clientId).toBeNull();
  });

  it("a checagem de duplicidade não vaza entre tenants", async () => {
    const email = `${randomUUID()}@duplicado.test`;
    await http()
      .post(BASE)
      .set("Cookie", cookieA)
      .send(contato("dup A", { email }))
      .expect(201);
    // Mesmo e-mail em B: não é duplicata de B, e a resposta não mostra o de A.
    const b = await http()
      .post(BASE)
      .set("Cookie", cookieB)
      .send(contato("dup B", { email }));
    expect(b.status).toBe(201);
    expect(JSON.stringify(b.body)).not.toContain("dup A");
  });

  it("chave de API de tenant SaaS e conta sem vínculo são recusadas (403)", async () => {
    const agente = await pessoa("agente", [TA], "AI");
    const { key, prefix } = generateApiKey();
    await prisma.userApiKey.create({
      data: {
        tenantId: TA,
        userId: agente,
        name: "sonda",
        prefix,
        keyHash: hashApiKey(key),
      },
    });
    expect(
      (await http().get(BASE).set("Authorization", `Bearer ${key}`)).status,
    ).toBe(403);

    const solto = await cookie(await pessoa("sem-vinculo", []));
    expect((await http().get(BASE).set("Cookie", solto)).status).toBe(403);
  });

  it("a agência segue igual: cria e lista no próprio tenant", async () => {
    const res = await http()
      .post(BASE)
      .set("Cookie", cookieAgencia)
      .send(contato("da agencia"))
      .expect(201);
    const gravado = await prisma.crmContact.findUniqueOrThrow({
      where: { id: res.body.contact.id },
    });
    expect(gravado.tenantId).toBe(AGENCIA);
    const lista = await http()
      .get(`${BASE}?q=${RUN}`)
      .set("Cookie", cookieAgencia)
      .expect(200);
    expect(
      (lista.body.contacts as { id: string }[]).map((c) => c.id),
    ).toContain(gravado.id);
  });
});
