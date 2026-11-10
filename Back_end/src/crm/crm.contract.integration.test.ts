/**
 * Contrato Next ↔ Nest do domínio CRM (fase 8): 401 em toda rota protegida +
 * fumaça mínima que não grava nada (ordem estática antes de `:id`, 403 de
 * não-dono, validação Zod/400, 404).
 *
 *   npx vitest run Back_end/src/crm/crm.contract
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
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-crm-somente-local";
const SPACE = "solar";
const BASE = "/api/painel/crm";
const sfx = randomUUID().slice(0, 8);
const TA = `crm-a-${sfx}`;
installAgencyTenant(TA);
const criados = { users: [] as string[], tenants: [] as string[] };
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
  await prisma.tenantMembership.deleteMany({ where: { tenantId: TA } });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa(opts: { owner?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-crm.test`,
      password: "x",
      name: `Pessoa CRM ${sfx}`,
      role: "colaborador",
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: TA,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest crm — sem credencial: 401", () => {
  const rotas: Array<["get" | "post" | "patch" | "delete", string]> = [
    ["get", BASE],
    ["post", BASE],
    ["get", `${BASE}/options`],
    ["get", `${BASE}/kpis`],
    ["get", `${BASE}/metas`],
    ["post", `${BASE}/metas`],
    ["delete", `${BASE}/metas/x`],
    ["get", `${BASE}/pipelines`],
    ["post", `${BASE}/pipelines`],
    ["get", `${BASE}/pipelines/x`],
    ["patch", `${BASE}/pipelines/x`],
    ["post", `${BASE}/pipelines/x/etapas`],
    ["patch", `${BASE}/pipelines/x/etapas/reordenar`],
    ["patch", `${BASE}/etapas/x`],
    ["delete", `${BASE}/etapas/x`],
    ["get", `${BASE}/contatos`],
    ["post", `${BASE}/contatos`],
    ["get", `${BASE}/contatos/x`],
    ["patch", `${BASE}/contatos/x`],
    ["delete", `${BASE}/contatos/x`],
    ["get", `${BASE}/catalogo`],
    ["post", `${BASE}/catalogo`],
    ["patch", `${BASE}/catalogo/x`],
    ["delete", `${BASE}/catalogo/x`],
    ["get", `${BASE}/x`],
    ["patch", `${BASE}/x`],
    ["delete", `${BASE}/x`],
    ["patch", `${BASE}/x/mover`],
    ["post", `${BASE}/x/perder`],
    ["get", `${BASE}/x/timeline`],
    ["post", `${BASE}/x/whatsapp`],
    ["post", `${BASE}/x/sugestao`],
    ["get", `${BASE}/x/recomendacao`],
    ["post", `${BASE}/x/necessidades`],
    ["get", `${BASE}/x/diagnostico`],
    ["patch", `${BASE}/x/diagnostico`],
    ["post", `${BASE}/x/concluir-diagnostico`],
    ["post", `${BASE}/x/concluir-qualificacao`],
    ["post", `${BASE}/x/converter-aquisicao`],
    ["post", `${BASE}/x/iniciar-teste`],
    ["get", `${BASE}/x/email`],
    ["post", `${BASE}/x/email`],
  ];

  it.each(rotas)("%s %s", async (metodo, caminho) => {
    const r = await request(app.getHttpServer())[metodo](caminho);
    expect(r.status).toBe(401);
  });
});

describe("Nest crm — fumaça", () => {
  it("rotas estáticas não viram :id de negócio", async () => {
    const { cookie } = await pessoa();
    // Se caíssem em `:id` seriam 404 de negócio.
    const kpis = await request(app.getHttpServer())
      .get(`${BASE}/kpis?period=invalido`)
      .set("Cookie", cookie);
    expect(kpis.status).toBe(400);
    expect(kpis.body.error).toBe("Período inválido (use AAAA-MM).");

    const catalogo = await request(app.getHttpServer())
      .get(`${BASE}/catalogo`)
      .set("Cookie", cookie);
    expect(catalogo.status).toBe(400);

    const contatos = await request(app.getHttpServer())
      .get(`${BASE}/contatos`)
      .set("Cookie", cookie);
    expect(contatos.status).toBe(200);
    expect(Array.isArray(contatos.body.contacts)).toBe(true);

    const options = await request(app.getHttpServer())
      .get(`${BASE}/options`)
      .set("Cookie", cookie);
    expect(options.status).toBe(200);
    expect(Array.isArray(options.body.deals)).toBe(true);
  });

  it("metas e escrita de pipeline/catálogo exigem dono → 403 para membro", async () => {
    const { cookie } = await pessoa({ owner: false });
    const chamadas: Array<["get" | "post" | "patch" | "delete", string]> = [
      ["get", `${BASE}/metas?period=2026-10`],
      ["post", `${BASE}/metas`],
      ["delete", `${BASE}/metas/x`],
      ["post", `${BASE}/pipelines`],
      ["patch", `${BASE}/pipelines/x`],
      ["post", `${BASE}/pipelines/x/etapas`],
      ["patch", `${BASE}/pipelines/x/etapas/reordenar`],
      ["patch", `${BASE}/etapas/x`],
      ["delete", `${BASE}/etapas/x`],
      ["post", `${BASE}/catalogo`],
      ["patch", `${BASE}/catalogo/x`],
      ["delete", `${BASE}/catalogo/x`],
    ];
    for (const [metodo, caminho] of chamadas) {
      const r = await request(app.getHttpServer())
        [metodo](caminho)
        .set("Cookie", cookie)
        .send({});
      expect(r.status, `${metodo} ${caminho}`).toBe(403);
    }
  });

  it("dono: validação antes de qualquer escrita → 400", async () => {
    const { cookie } = await pessoa({ owner: true });
    const semPeriodo = await request(app.getHttpServer())
      .get(`${BASE}/metas`)
      .set("Cookie", cookie);
    expect(semPeriodo.status).toBe(400);
    expect(semPeriodo.body.error).toBe("Informe period=AAAA-MM.");

    for (const caminho of [`${BASE}/pipelines`, `${BASE}/catalogo`]) {
      const r = await request(app.getHttpServer())
        .post(caminho)
        .set("Cookie", cookie)
        .send({});
      expect(r.status, caminho).toBe(400);
      expect(r.body.error).toBe("Dados inválidos.");
    }
  });

  it("corpo inválido → 400 (Zod) em criar negócio, contato e converter", async () => {
    const { cookie } = await pessoa();
    for (const caminho of [BASE, `${BASE}/contatos`]) {
      const r = await request(app.getHttpServer())
        .post(caminho)
        .set("Cookie", cookie)
        .send({});
      expect(r.status, caminho).toBe(400);
      expect(r.body.error).toBe("Dados inválidos.");
    }
    const converter = await request(app.getHttpServer())
      .post(`${BASE}/inexistente/converter-aquisicao`)
      .set("Cookie", cookie)
      .send({});
    expect(converter.status).toBe(400);
    expect(converter.body.error).toBe("Escolha um pacote.");
  });

  it("e-mail: prévia sem destinatário válido → 400", async () => {
    const { cookie } = await pessoa();
    const r = await request(app.getHttpServer())
      .get(`${BASE}/inexistente/email?recipient=nao-e-email`)
      .set("Cookie", cookie);
    expect(r.status).toBe(400);
  });

  it("negócio e contato inexistentes → 404", async () => {
    const { cookie } = await pessoa();
    for (const caminho of [
      `${BASE}/inexistente-${sfx}`,
      `${BASE}/inexistente-${sfx}/timeline`,
      `${BASE}/contatos/inexistente-${sfx}`,
    ]) {
      const r = await request(app.getHttpServer())
        .get(caminho)
        .set("Cookie", cookie);
      expect(r.status, caminho).toBe(404);
    }
  });
});
