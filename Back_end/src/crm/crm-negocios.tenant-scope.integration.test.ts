/**
 * Negócios pelo núcleo, liberados a tenant SaaS (Feature-017.3c-2) — contrato
 * Nest real, A × B × agência, cota em `enforce` e espiões da agência.
 *
 * O direito efetivo vem do resolvedor PURO com uma oferta montada aqui (teto
 * `openDeals` = 2): os produtos do banco pertencem a outras suítes.
 *
 *   npx vitest run Back_end/src/crm/crm-negocios.tenant-scope.integration.test.ts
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
vi.mock("@backend/lib/automacoes/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/automacoes/repository")
  >()),
  triggerAutomationsByType: vi.fn().mockResolvedValue(0),
}));
vi.mock("@backend/lib/tracking/crmPurchase", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/tracking/crmPurchase")
  >()),
  sendMetaPurchaseForWonDeal: vi.fn().mockResolvedValue(undefined),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { sendMetaPurchaseForWonDeal } from "@backend/lib/tracking/crmPurchase";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-negocios-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const AGENCIA = "leadforge";
const BASE = "/api/painel/crm/negocios";
const RUN = `ng${Date.now()}`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];

beforeEach(() => {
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
                write: true,
                limits: { openDeals: 2 },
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
      name: `Pessoa ${rotulo}`,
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
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.crmContact.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.pipeline.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}, 60_000);

/** Quadro do funil padrão de quem chama: etapas por categoria. */
async function etapas(c: string) {
  const res = await http().get(BASE).set("Cookie", c).expect(200);
  const stages = res.body.stages as {
    id: string;
    category: string;
    deals: { id: string }[];
  }[];
  const de = (cat: string) => stages.find((s) => s.category === cat)!.id;
  return { stages, won: de("WON"), lost: de("LOST"), aberta: stages[0]!.id };
}

describe("negócios × tenant SaaS (017.3c-2)", () => {
  it("cria no próprio tenant, na etapa inicial; B e a agência não alcançam", async () => {
    const ta = await tenant("a");
    const a = await pessoa("a", ta);
    const tb = await tenant("b");
    const b = await pessoa("b", tb);
    const ag = await pessoa("agencia", AGENCIA);

    const res = await http()
      .post(BASE)
      .set("Cookie", a.cookie)
      .send({ title: `${RUN} de A` })
      .expect(201);
    const id = res.body.deal.id as string;
    const gravado = await prisma.deal.findUniqueOrThrow({ where: { id } });
    expect(gravado.tenantId).toBe(ta);
    expect(gravado.space).toBe("marketing");

    const quadroA = await etapas(a.cookie);
    expect(quadroA.stages[0]!.deals.map((d) => d.id)).toContain(id);
    const quadroB = await etapas(b.cookie);
    expect(
      quadroB.stages.flatMap((s) => s.deals.map((d) => d.id)),
    ).not.toContain(id);

    expect(
      (await http().get(`${BASE}/${id}`).set("Cookie", b.cookie)).status,
    ).toBe(404);
    // Nem a rota de negócios da agência alcança o negócio de A.
    expect(
      (await http().get(`/api/painel/crm/${id}`).set("Cookie", ag.cookie))
        .status,
    ).toBe(404);
  });

  it("IDOR: B não edita, não move, não exclui e não lê o histórico do negócio de A", async () => {
    const ta = await tenant("a2");
    const a = await pessoa("a2", ta);
    const tb = await tenant("b2");
    const b = await pessoa("b2", tb);
    const id = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} alvo` })
        .expect(201)
    ).body.deal.id;
    const { won } = await etapas(b.cookie);

    expect(
      (
        await http()
          .patch(`${BASE}/${id}`)
          .set("Cookie", b.cookie)
          .send({ title: `${RUN} invadido` })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/${id}/mover`)
          .set("Cookie", b.cookie)
          .send({ stageId: won })
      ).status,
    ).toBe(404);
    expect(
      (await http().delete(`${BASE}/${id}`).set("Cookie", b.cookie)).status,
    ).toBe(404);
    expect(
      (await http().get(`${BASE}/${id}/historico`).set("Cookie", b.cookie))
        .status,
    ).toBe(404);
    const depois = await prisma.deal.findUniqueOrThrow({ where: { id } });
    expect(depois.title).toBe(`${RUN} alvo`);
    expect(depois.deletedAt).toBeNull();
  });

  it("relações só no mesmo tenant: contato, etapa e responsável alheios e campo da agência são 400", async () => {
    const ta = await tenant("a3");
    const a = await pessoa("a3", ta);
    const tb = await tenant("b3");
    const b = await pessoa("b3", tb);
    const estranho = await pessoa("solto", tb, "member");
    const contatoB = await prisma.crmContact.create({
      data: { tenantId: tb, space: "marketing", name: `${RUN} contato B` },
    });
    const { aberta: etapaB } = await etapas(b.cookie);

    const tentar = (corpo: object) =>
      http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} rel`, ...corpo });
    expect((await tentar({ contactId: contatoB.id })).status).toBe(400);
    expect((await tentar({ stageId: etapaB })).status).toBe(400);
    expect((await tentar({ assigneeId: estranho.id })).status).toBe(400);
    expect((await tentar({ clientId: "qualquer" })).status).toBe(400);
    expect((await tentar({ comboId: "qualquer" })).status).toBe(400);
    expect(
      await prisma.deal.count({ where: { tenantId: ta, title: `${RUN} rel` } }),
    ).toBe(0);
  });

  it("ganho e perda manuais: perda exige motivo; nada aciona n8n nem Meta", async () => {
    const ta = await tenant("a4");
    const a = await pessoa("a4", ta);
    const { won, lost } = await etapas(a.cookie);
    vi.mocked(triggerAutomationsByType).mockClear();
    vi.mocked(sendMetaPurchaseForWonDeal).mockClear();

    const id = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} ganho` })
        .expect(201)
    ).body.deal.id;
    await http()
      .patch(`${BASE}/${id}/mover`)
      .set("Cookie", a.cookie)
      .send({ stageId: won })
      .expect(200);
    expect(
      (await prisma.deal.findUniqueOrThrow({ where: { id } })).wonAt,
    ).not.toBeNull();

    const id2 = (
      await http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} perda` })
        .expect(201)
    ).body.deal.id;
    expect(
      (
        await http()
          .patch(`${BASE}/${id2}/mover`)
          .set("Cookie", a.cookie)
          .send({ stageId: lost })
      ).status,
    ).toBe(400);
    await http()
      .patch(`${BASE}/${id2}/mover`)
      .set("Cookie", a.cookie)
      .send({ stageId: lost, lossReason: "Sem orçamento" })
      .expect(200);
    const perdido = await prisma.deal.findUniqueOrThrow({ where: { id: id2 } });
    expect(perdido.lostAt).not.toBeNull();
    expect(perdido.lossReason).toBe("Sem orçamento");

    expect(triggerAutomationsByType).not.toHaveBeenCalled();
    expect(sendMetaPurchaseForWonDeal).not.toHaveBeenCalled();
    const hist = await http()
      .get(`${BASE}/${id}/historico`)
      .set("Cookie", a.cookie)
      .expect(200);
    expect((hist.body.events as { type: string }[]).map((e) => e.type)).toEqual(
      expect.arrayContaining(["deal.created", "deal.stage_changed"]),
    );
  });

  it("enforce: teto de negócios abertos; ganho libera vaga; reabrir no teto é 409", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("a5");
    const a = await pessoa("a5", ta);
    const { won, aberta } = await etapas(a.cookie);
    const criar = (t: string) =>
      http()
        .post(BASE)
        .set("Cookie", a.cookie)
        .send({ title: `${RUN} ${t}` });

    const primeiro = (await criar("1").expect(201)).body.deal.id;
    await criar("2").expect(201);
    const terceiro = await criar("3");
    expect(terceiro.status).toBe(409);
    expect(terceiro.body.code).toBe("PLAN_LIMIT");

    // Ganho libera a vaga (D42).
    await http()
      .patch(`${BASE}/${primeiro}/mover`)
      .set("Cookie", a.cookie)
      .send({ stageId: won })
      .expect(200);
    await criar("3 depois do ganho").expect(201);

    // Reabrir o ganho com o teto cheio consome cota: 409, e o negócio segue ganho.
    const reabrir = await http()
      .patch(`${BASE}/${primeiro}/mover`)
      .set("Cookie", a.cookie)
      .send({ stageId: aberta });
    expect(reabrir.status).toBe(409);
    expect(
      (await prisma.deal.findUniqueOrThrow({ where: { id: primeiro } })).stage,
    ).toBe("WON");
    expect(
      await prisma.deal.count({
        where: {
          tenantId: ta,
          deletedAt: null,
          stage: { notIn: ["WON", "LOST"] },
        },
      }),
    ).toBe(2);
  });

  it("enforce: excluir libera vaga e editar acima do teto continua (D42)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("a6");
    const a = await pessoa("a6", ta);
    const ids: string[] = [];
    for (const t of ["x", "y"]) {
      ids.push(
        (
          await http()
            .post(BASE)
            .set("Cookie", a.cookie)
            .send({ title: `${RUN} ${t}` })
            .expect(201)
        ).body.deal.id,
      );
    }
    await http()
      .patch(`${BASE}/${ids[0]}`)
      .set("Cookie", a.cookie)
      .send({ title: `${RUN} editado` })
      .expect(200);
    await http()
      .delete(`${BASE}/${ids[1]}`)
      .set("Cookie", a.cookie)
      .expect(200);
    await http()
      .post(BASE)
      .set("Cookie", a.cookie)
      .send({ title: `${RUN} z` })
      .expect(201);
  });
});
