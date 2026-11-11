/**
 * Tarefas pelo núcleo, liberadas a tenant SaaS (Feature-017.4a) — contrato
 * Nest real, A × B × agência, relações e "só leitura" (D42).
 *
 *   npx vitest run Back_end/src/tarefas/tarefas-itens.tenant-scope.integration.test.ts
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

const SEGREDO = "segredo-tarefas-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const AGENCIA = "leadforge";
const BASE = "/api/painel/tarefas/itens";
const RUN = `tf${Date.now()}`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
let escrita = true;

beforeEach(() => {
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
                key: "flow.projetos",
                features: ["task"],
                write: escrita,
                limits: {},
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
const todas = (body: { columns: { tasks: { id: string }[] }[] }) =>
  body.columns.flatMap((c) => c.tasks.map((t) => t.id));

beforeAll(async () => {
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
  await prisma.task.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.crmContact.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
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

describe("tarefas × tenant SaaS (017.4a)", () => {
  it("cria no próprio tenant, no status inicial; B e a agência não alcançam", async () => {
    const a = await pessoa("a", await tenant("a"));
    const b = await pessoa("b", await tenant("b"));
    const ag = await pessoa("ag", AGENCIA, "member");
    const res = await http()
      .post(BASE)
      .set("Cookie", a.cookie)
      .send({ title: `${RUN} de A` })
      .expect(201);
    const id = res.body.task.id as string;
    const gravada = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(gravada.tenantId).toBe(tenantIds.at(-2));
    expect(gravada.space).toBe("marketing");

    expect(
      todas((await http().get(BASE).set("Cookie", a.cookie).expect(200)).body),
    ).toContain(id);
    expect(
      todas((await http().get(BASE).set("Cookie", b.cookie).expect(200)).body),
    ).not.toContain(id);
    expect(
      (await http().get(`${BASE}/${id}`).set("Cookie", b.cookie)).status,
    ).toBe(404);
    // Nem a rota de tarefas da agência alcança a tarefa de A.
    expect(
      (await http().get(`/api/painel/tarefas/${id}`).set("Cookie", ag.cookie))
        .status,
    ).toBe(404);
  });

  it("IDOR: B não edita, não move e não exclui a tarefa de A", async () => {
    const a = await pessoa("a2", await tenant("a2"));
    const b = await pessoa("b2", await tenant("b2"));
    const id = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} alvo` })
        .expect(201)
    ).body.task.id;
    expect(
      (
        await http()
          .patch(`${BASE}/${id}`)
          .set("Cookie", b.cookie)
          .send({ title: `${RUN} invadida` })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/${id}/mover`)
          .set("Cookie", b.cookie)
          .send({ status: "DONE" })
      ).status,
    ).toBe(404);
    expect(
      (await http().delete(`${BASE}/${id}`).set("Cookie", b.cookie)).status,
    ).toBe(404);
    const depois = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(depois.title).toBe(`${RUN} alvo`);
    expect(depois.status).not.toBe("DONE");
    expect(depois.deletedAt).toBeNull();
  });

  it("relações e campos: responsável, contato e negócio alheios, status de outro espaço e campos da agência são 400", async () => {
    const ta = await tenant("a3");
    const tb = await tenant("b3");
    const a = await pessoa("a3", ta);
    const deB = await pessoa("b3", tb);
    const contatoB = await prisma.crmContact.create({
      data: { tenantId: tb, space: "marketing", name: `${RUN} cB` },
    });
    const negocioB = await prisma.deal.create({
      data: { tenantId: tb, space: "marketing", title: `${RUN} nB` },
    });
    const tentar = (extra: object) =>
      http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} rel`, ...extra });
    for (const extra of [
      { assigneeId: deB.id },
      { contactId: contatoB.id },
      { dealId: negocioB.id },
      { status: "SOLAR_LEAD" },
      { clientId: "x" },
      { projectPlanId: "x" },
      { recurrence: "WEEKLY" },
    ]) {
      expect((await tentar(extra)).status, JSON.stringify(extra)).toBe(400);
    }
    expect(
      await prisma.task.count({ where: { tenantId: ta, title: `${RUN} rel` } }),
    ).toBe(0);
  });

  it("mover para concluído marca completedAt e voltar limpa", async () => {
    const a = await pessoa("a4", await tenant("a4"));
    const id = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} ciclo` })
        .expect(201)
    ).body.task.id;
    await http()
      .patch(`${BASE}/${id}/mover`)
      .set("Cookie", a.cookie)
      .send({ status: "DONE" })
      .expect(200);
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id } })).completedAt,
    ).not.toBeNull();
    await http()
      .patch(`${BASE}/${id}/mover`)
      .set("Cookie", a.cookie)
      .send({ status: "TODO" })
      .expect(200);
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id } })).completedAt,
    ).toBeNull();
  });

  it("enforce em só leitura: criar, editar e mover são 409; excluir continua (D42)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const a = await pessoa("a5", await tenant("a5"));
    const id = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} antes` })
        .expect(201)
    ).body.task.id;
    escrita = false;
    const criar = await http()
      .post(BASE)
      .set("Cookie", a.cookie)
      .send({ title: `${RUN} depois` });
    expect(criar.status).toBe(409);
    expect(criar.body.code).toBe("PLAN_READ_ONLY");
    expect(
      (
        await http()
          .patch(`${BASE}/${id}`)
          .set("Cookie", a.cookie)
          .send({ title: `${RUN} edit` })
      ).status,
    ).toBe(409);
    expect(
      (
        await http()
          .patch(`${BASE}/${id}/mover`)
          .set("Cookie", a.cookie)
          .send({ status: "DONE" })
      ).status,
    ).toBe(409);
    // Leitura continua.
    await http().get(`${BASE}/${id}`).set("Cookie", a.cookie).expect(200);
    await http().delete(`${BASE}/${id}`).set("Cookie", a.cookie).expect(200);
  });
});
