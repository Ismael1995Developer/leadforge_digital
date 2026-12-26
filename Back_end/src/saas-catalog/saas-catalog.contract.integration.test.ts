/**
 * Contrato Nest da consulta SaaS (Feature-012): master, admin de tenant,
 * colaborador e anônimo. Banco descartável `_test` / `_ci`.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-catalog/saas-catalog.contract.integration.test.ts --maxWorkers=1
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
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
import {
  assignSimulatedPackage,
  grantAddon,
  insertModule,
  insertProduct,
  provisionFreeOrganization,
  publishOfferVersion,
} from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import { setSignupAccess } from "@backend/lib/saas-catalog/signup-access";
import { disableTriggersForTest } from "@backend/lib/saas-billing/ledger-test-support";
import type { CatalogModule } from "@backend/lib/saas-catalog/types";
import { AppModule } from "../app.module";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const SEGREDO = "segredo-contrato-saas-somente-local";
const BASE = "/api/painel/saas";
const DAY = 24 * 60 * 60 * 1000;
const RUN = `m3${Date.now()}`;
const crm = (openDeals: number): CatalogModule => ({
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals },
});

const criados: string[] = [];
let app: INestApplication;
let productId = "";
let ativaId = "";
let encerradaId = "";
let masterCookie = "";
let masterId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const segredoOriginal = process.env.AUTH_SECRET;

function offerSnapshot() {
  return {
    packages: {
      free: [crm(10)],
      plus: [crm(100)],
      premium: [crm(1000)],
    },
    promotion: { durationDays: 90, modules: [crm(1000)] },
  };
}

async function purgeProduct(id: string) {
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId: id },
    select: { organizationId: true },
  });
  const ids = [
    ...new Set(
      [
        ativaId,
        encerradaId,
        ...bindings.map((row) => row.organizationId),
      ].filter(Boolean),
    ),
  ];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
    await disableTriggersForTest(tx);
    // 018.2/018.3: o negócio do CRM "SaaS Gestão" e as assinaturas de teste
    // referenciam a organização (FK Restrict).
    await tx.deal.deleteMany({ where: { saasOrganizationId: { in: ids } } });
    await tx.saasSubscription.deleteMany({ where: { productId: id } });
    await tx.saasProvision.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasAddonGrant.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (ids.length > 0) {
      await tx.saasOrganization.deleteMany({ where: { id: { in: ids } } });
    }
    await tx.saasOfferDraft.deleteMany({ where: { productId: id } });
    await tx.saasOfferRelease.deleteMany({ where: { productId: id } });
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

async function pessoa(
  role: "admin" | "colaborador",
  opts: { master?: boolean } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@saas-painel.test`,
      password: "x",
      name: `Pessoa SaaS ${role}`,
      role,
      kind: "HUMAN",
      spaces: ["marketing"],
      isMasterAdmin: opts.master === true,
      twoFactorEnabled: opts.master === true,
    },
  });
  if (!opts.master) criados.push(user.id);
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

const http = () => request(app.getHttpServer());

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  tenantsBefore = await prisma.tenant.count();
  invoicesBefore = await prisma.invoice.count();
  paymentsBefore = await prisma.payment.count();

  const existing = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (existing && !existing.name.startsWith("m3")) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não apaga essa linha.",
    );
  }
  if (existing) await purgeProduct(existing.id);

  const seeded = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: "erp_juridico",
      name: `${RUN} ERP`,
    });
    await insertModule(tx, {
      productId: product.id,
      key: "flow.crm",
      name: "CRM",
    });
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: offerSnapshot(),
      now: new Date(),
    });
    const encerrada = await provisionFreeOrganization(tx, {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      name: `${RUN} encerrada`,
      productKey: "erp_juridico",
      offerVersionId: version.id,
      idempotencyKey: `${RUN}-encerrada`,
      now: new Date(Date.now() - 200 * DAY),
    });
    const ativa = await provisionFreeOrganization(tx, {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      name: `${RUN} ativa`,
      productKey: "erp_juridico",
      offerVersionId: version.id,
      idempotencyKey: `${RUN}-ativa`,
      now: new Date(),
    });
    const scope = AuthorizedOrganizationScope.fromLoadedRow({
      id: ativa.organizationId,
    });
    await assignSimulatedPackage(tx, {
      scope,
      productKey: "erp_juridico",
      packageCode: "plus",
      standing: "active",
      periodEndsAt: null,
    });
    await grantAddon(tx, {
      scope,
      productKey: "erp_juridico",
      moduleKey: "flow.crm",
      stack: "add",
      metric: "openDeals",
      amount: 5,
      standing: "active",
      periodEndsAt: null,
      idempotencyKey: `${RUN}-addon`,
      module: null,
    });
    return {
      productId: product.id,
      ativaId: ativa.organizationId,
      encerradaId: encerrada.organizationId,
    };
  });
  productId = seeded.productId;
  ativaId = seeded.ativaId;
  encerradaId = seeded.encerradaId;
  await prisma.saasOfferVersion.create({
    data: {
      productId,
      versionNumber: 2,
      limitsApproved: false,
      snapshot: { secretQuota: 99999 } as Prisma.InputJsonValue,
    },
  });

  const master = await pessoa("admin", { master: true });
  masterCookie = master.cookie;
  masterId = master.id;

  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterEach(async () => {
  const ids = criados.splice(0).filter((id) => id !== masterId);
  if (ids.length === 0) return;
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

afterAll(async () => {
  await app?.close();
  await prisma.saasCoupon.deleteMany({
    where: { code: { startsWith: RUN.toUpperCase() } },
  });
  if (productId) await purgeProduct(productId);
  const users = [...criados, masterId].filter(Boolean);
  if (users.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  process.env.AUTH_SECRET = segredoOriginal;
}, 60_000);

describe("Nest saas — acesso", () => {
  it("anônimo recebe 401 no catálogo, na lista e no detalhe", async () => {
    expect((await http().get(`${BASE}/catalogo`)).status).toBe(401);
    expect((await http().get(`${BASE}/organizacoes`)).status).toBe(401);
    expect((await http().get(`${BASE}/organizacoes/${ativaId}`)).status).toBe(
      401,
    );
  });

  it("colaborador e admin de tenant recebem 403 sem distinguir id existente", async () => {
    for (const role of ["colaborador", "admin"] as const) {
      const { cookie } = await pessoa(role);
      for (const path of [
        `${BASE}/catalogo`,
        `${BASE}/organizacoes`,
        `${BASE}/organizacoes/${ativaId}`,
        `${BASE}/organizacoes/org_missing_00000001`,
      ]) {
        const res = await http().get(path).set("Cookie", cookie);
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain(RUN);
      }
    }
  });

  it("POST no catálogo não grava", async () => {
    const antes = await prisma.saasOrganization.count();
    const res = await http()
      .post(`${BASE}/catalogo`)
      .set("Cookie", masterCookie)
      .send({ name: "nao-pode" });
    expect(res.status).toBe(404);
    expect(await prisma.saasOrganization.count()).toBe(antes);
  });
});

describe("Nest saas — consulta do master", () => {
  it("lista o catálogo com rascunho e sem o snapshot", async () => {
    const res = await http()
      .get(`${BASE}/catalogo`)
      .set("Cookie", masterCookie)
      .expect(200);
    const product = res.body.products.find(
      (row: { key: string }) => row.key === "erp_juridico",
    );
    expect(
      product.versions.map(
        (row: { versionNumber: number; published: boolean }) => ({
          versionNumber: row.versionNumber,
          published: row.published,
        }),
      ),
    ).toEqual([
      { versionNumber: 1, published: true },
      { versionNumber: 2, published: false },
    ]);
    expect(JSON.stringify(res.body)).not.toContain("secretQuota");
    expect(JSON.stringify(res.body)).not.toContain("openDeals");
  });

  it("filtra, pagina e recusa página inválida", async () => {
    const invalida = await http()
      .get(`${BASE}/organizacoes?page=0`)
      .set("Cookie", masterCookie);
    expect(invalida.status).toBe(400);

    const grande = await http()
      .get(`${BASE}/organizacoes?pageSize=51`)
      .set("Cookie", masterCookie);
    expect(grande.status).toBe(400);

    const outra = await http()
      .get(`${BASE}/organizacoes?q=${RUN}&product=leadforge_flow`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(outra.body.total).toBe(0);

    const primeira = await http()
      .get(`${BASE}/organizacoes?q=${RUN}&page=1&pageSize=1`)
      .set("Cookie", masterCookie)
      .expect(200);
    const segunda = await http()
      .get(`${BASE}/organizacoes?q=${RUN}&page=2&pageSize=1`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(primeira.body.total).toBe(2);
    expect(segunda.body.total).toBe(2);
    expect(primeira.body.items).toHaveLength(1);
    expect(segunda.body.items).toHaveLength(1);
    expect(primeira.body.items[0].id).not.toBe(segunda.body.items[0].id);
    const nomes = [primeira.body.items[0].name, segunda.body.items[0].name];
    expect(nomes.some((nome: string) => nome.includes("ativa"))).toBe(true);
    expect(nomes.some((nome: string) => nome.includes("encerrada"))).toBe(true);

    const busca = await http()
      .get(`${BASE}/organizacoes?q=${encodeURIComponent(RUN + " ativa")}`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(busca.body.items).toHaveLength(1);
    expect(busca.body.items[0].products[0].published).toBe(true);
    expect(busca.body.items[0].products[0].promotionEndsAt).toEqual(
      expect.any(String),
    );
  });

  it("detalhe calcula o direito no servidor e esconde dado pessoal", async () => {
    const res = await http()
      .get(`${BASE}/organizacoes/${ativaId}?now=2099-01-01`)
      .set("Cookie", masterCookie)
      .expect(200);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("leadforge");
    expect(raw).not.toMatch(/"email"|"tenantId"|"invoiceId"|"document"/);
    expect(res.body.products[0].packages[0]).toMatchObject({
      packageCode: "plus",
      simulated: true,
    });
    expect(res.body.products[0].addons[0]).toMatchObject({
      moduleKey: "flow.crm",
      simulated: true,
    });
    expect(res.body.products[0].rights.generatesInvoice).toBe(false);
    expect(res.body.products[0].rights.paidPackageApplies).toBe(true);
    expect(res.body.products[0].rights.promotionApplies).toBe(false);
    expect(
      new Date(res.body.products[0].promotions[0].endsAt).getTime(),
    ).toBeGreaterThan(Date.now());
    expect(res.body.calculatedAt).not.toContain("2099");

    const velha = await http()
      .get(`${BASE}/organizacoes/${encerradaId}?now=2099-01-01`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(velha.body.products[0].rights.promotionApplies).toBe(false);
    expect(velha.body.calculatedAt).not.toContain("2099");
    expect(
      new Date(velha.body.products[0].promotions[0].endsAt).getTime(),
    ).toBeLessThan(Date.now());

    const ausente = await http()
      .get(`${BASE}/organizacoes/org_missing_00000001`)
      .set("Cookie", masterCookie);
    expect(ausente.status).toBe(404);
  });
});

// ── 018.3 — concessões administrativas (pacote e complemento) ──────────────

async function novaOrg(label: string): Promise<string> {
  const v1 = await prisma.saasOfferVersion.findFirstOrThrow({
    where: { productId, versionNumber: 1 },
  });
  const out = await prisma.$transaction((tx) =>
    provisionFreeOrganization(tx, {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      name: `${RUN} ${label}`,
      productKey: "erp_juridico",
      offerVersionId: v1.id,
      idempotencyKey: `${RUN}-${label}-${randomUUID()}`,
      now: new Date(),
    }),
  );
  return out.organizationId;
}

const pacote = (id: string, body: object, cookie = masterCookie) =>
  http()
    .post(`${BASE}/organizacoes/${id}/pacote`)
    .set("Cookie", cookie)
    .send(body);
const complemento = (id: string, body: object, cookie = masterCookie) =>
  http()
    .post(`${BASE}/organizacoes/${id}/complemento`)
    .set("Cookie", cookie)
    .send(body);

const PLUS = {
  productKey: "erp_juridico",
  packageCode: "plus",
  standing: "active",
};
const chave = () => `k-${randomUUID()}`;
const ADD = {
  productKey: "erp_juridico",
  moduleKey: "flow.crm",
  stack: "add",
  metric: "openDeals",
  amount: 5,
};

const dealDe = (organizationId: string) =>
  prisma.deal.findFirst({
    where: {
      tenantId: "leadforge",
      space: "marketing",
      saasOrganizationId: organizationId,
    },
    include: { pipelineStage: true },
  });

describe("Nest saas — concessões administrativas (018.3)", () => {
  it("só o Master concede: anônimo 401, colaborador e admin comum 403", async () => {
    const org = await novaOrg("acesso");
    for (const rota of ["pacote", "complemento"] as const) {
      const url = `${BASE}/organizacoes/${org}/${rota}`;
      expect((await http().post(url).send({})).status).toBe(401);
      const colab = await pessoa("colaborador");
      expect(
        (await http().post(url).set("Cookie", colab.cookie).send({})).status,
      ).toBe(403);
      const admin = await pessoa("admin");
      expect(
        (await http().post(url).set("Cookie", admin.cookie).send({})).status,
      ).toBe(403);
    }
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: org },
      }),
    ).toBe(0);
  });

  it("concede Plus: grava, registra o autor, atualiza o CRM e não cria cobrança", async () => {
    const org = await novaOrg("plus");
    const res = await pacote(org, PLUS).expect(200);
    expect(res.body).toEqual({ ok: true, created: true });

    const evento = await prisma.saasGrantEvent.findFirstOrThrow({
      where: { organizationId: org, kind: "package_assigned" },
    });
    expect(evento.payload).toMatchObject({
      packageCode: "plus",
      simulated: true,
      actorId: masterId,
    });
    const deal = await dealDe(org);
    expect(deal?.pipelineStage?.slug).toBe("saas_plus");

    const detalhe = await http()
      .get(`${BASE}/organizacoes/${org}`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(detalhe.body.products[0].rights.paidPackageApplies).toBe(true);
    expect(detalhe.body.products[0].rights.generatesInvoice).toBe(false);
  });

  it("repetir o mesmo pacote não duplica; encerrar vira Cancelada no CRM", async () => {
    const org = await novaOrg("idem");
    await pacote(org, PLUS).expect(200);
    const again = await pacote(org, PLUS).expect(200);
    expect(again.body.created).toBe(false);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: org },
      }),
    ).toBe(1);

    const fim = await pacote(org, { ...PLUS, standing: "ended" }).expect(200);
    expect(fim.body.created).toBe(true);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: org },
      }),
    ).toBe(2);
    expect((await dealDe(org))?.pipelineStage?.slug).toBe("saas_cancelada");
  });

  it("recusa 409 quando a organização tem assinatura paga em vigor", async () => {
    const org = await novaOrg("paga");
    const v1 = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 1 },
    });
    await prisma.$transaction(async (tx) => {
      await disableTriggersForTest(tx);
      await tx.saasSubscription.create({
        data: {
          organizationId: org,
          productId,
          offerVersionId: v1.id,
          holderUserId: "titular-de-teste",
          packageCode: "plus",
          billingCycle: "monthly",
          consentQuoteHash: "a".repeat(64),
          consentAt: new Date(),
          idempotencyKey: `${RUN}-sub-${randomUUID()}`,
          status: "active",
          currentPeriodStart: new Date(Date.now() - DAY),
          currentPeriodEnd: new Date(Date.now() + 29 * DAY),
        },
      });
    });
    const res = await pacote(org, { ...PLUS, packageCode: "premium" });
    expect(res.status).toBe(409);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: org },
      }),
    ).toBe(0);
  });

  it("valida o corpo: campo estranho, pacote free, passado e organização inexistente", async () => {
    const org = await novaOrg("valida");
    // O servidor decide a organização: corpo com organizationId é recusado.
    expect(
      (await pacote(org, { ...PLUS, organizationId: "outra-org-12345" }))
        .status,
    ).toBe(400);
    expect((await pacote(org, { ...PLUS, packageCode: "free" })).status).toBe(
      400,
    );
    expect(
      (await pacote(org, { ...PLUS, periodEndsAt: "2020-01-01T00:00:00Z" }))
        .status,
    ).toBe(400);
    expect((await pacote(org, { ...PLUS, standing: "past_due" })).status).toBe(
      400,
    );
    expect((await pacote("org_missing_00000001", PLUS)).status).toBe(404);
    expect((await pacote("x", PLUS)).status).toBe(404);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: org },
      }),
    ).toBe(0);
  });

  it("complemento: grava com autor, é idempotente pela chave e a chave não vaza entre organizações", async () => {
    const a = await novaOrg("add-a");
    const b = await novaOrg("add-b");
    const key = chave();

    const first = await complemento(a, { ...ADD, idempotencyKey: key }).expect(
      200,
    );
    expect(first.body.created).toBe(true);
    const repeat = await complemento(a, { ...ADD, idempotencyKey: key }).expect(
      200,
    );
    expect(repeat.body.created).toBe(false);
    expect(
      await prisma.saasAddonGrant.count({ where: { organizationId: a } }),
    ).toBe(1);
    const evento = await prisma.saasGrantEvent.findFirstOrThrow({
      where: { organizationId: a, kind: "addon_granted" },
    });
    expect(evento.payload).toMatchObject({
      actorId: masterId,
      simulated: true,
    });

    // A mesma chave em OUTRA organização: 409 e nada gravado nela.
    expect((await complemento(b, { ...ADD, idempotencyKey: key })).status).toBe(
      409,
    );
    expect(
      await prisma.saasAddonGrant.count({ where: { organizationId: b } }),
    ).toBe(0);
  });

  it("complemento: o módulo vem do snapshot da versão, nunca do corpo", async () => {
    const org = await novaOrg("grant");
    const base = {
      productKey: "erp_juridico",
      stack: "grant",
      moduleKey: "flow.crm",
    };
    // Módulo que não existe na versão da organização → 400.
    expect(
      (
        await complemento(org, {
          ...base,
          moduleKey: "flow.inexistente",
          idempotencyKey: chave(),
        })
      ).status,
    ).toBe(400);
    // Snapshot enviado pelo cliente é recusado (corpo estrito).
    expect(
      (
        await complemento(org, {
          ...base,
          idempotencyKey: chave(),
          moduleSnapshot: { key: "flow.crm", limits: { openDeals: 999999 } },
        })
      ).status,
    ).toBe(400);
    expect(
      await prisma.saasAddonGrant.count({ where: { organizationId: org } }),
    ).toBe(0);

    await complemento(org, { ...base, idempotencyKey: chave() }).expect(200);
    const grant = await prisma.saasAddonGrant.findFirstOrThrow({
      where: { organizationId: org },
    });
    // Gravado a partir da versão congelada (openDeals do snapshot, não do cliente).
    expect(grant.moduleSnapshot).toMatchObject({ key: "flow.crm" });
    expect(JSON.stringify(grant.moduleSnapshot)).not.toContain("999999");
  });

  it("complemento: combinações inválidas de módulo, métrica e quantidade", async () => {
    const org = await novaOrg("invalido");
    const k = () => ({ idempotencyKey: chave() });
    expect(
      (await complemento(org, { ...ADD, ...k(), metric: null })).status,
    ).toBe(400);
    expect((await complemento(org, { ...ADD, ...k(), amount: 0 })).status).toBe(
      400,
    );
    expect(
      (await complemento(org, { ...ADD, ...k(), amount: 1.5 })).status,
    ).toBe(400);
    expect(
      (
        await complemento(org, {
          productKey: "erp_juridico",
          stack: "grant",
          moduleKey: "flow.crm",
          metric: "openDeals",
          amount: 3,
          ...k(),
        })
      ).status,
    ).toBe(400);
    expect(
      (await complemento(org, { ...ADD, idempotencyKey: "curta" })).status,
    ).toBe(400);
    expect(
      await prisma.saasAddonGrant.count({ where: { organizationId: org } }),
    ).toBe(0);
  });
});

// ── 018.4 — edição de oferta (preço e cotas) por nova versão ───────────────

const OFERTA = `${BASE}/ofertas/erp_juridico`;
const atual = (cookie = masterCookie) =>
  http().get(`${OFERTA}/atual`).set("Cookie", cookie);
const publicar = (body: object, cookie = masterCookie) =>
  http().post(`${OFERTA}/versoes`).set("Cookie", cookie).send(body);
const MOTIVO = "Ajuste de teste do painel de preço";

async function base() {
  return (await atual().expect(200)).body as {
    baseVersionId: string;
    baseVersionNumber: number;
    nextVersionNumber: number;
    pricing: unknown;
    packages: Record<
      string,
      { moduleKey: string; limits: Record<string, number> }[]
    >;
  };
}

describe("Nest saas — oferta: preço e cotas por nova versão (018.4)", () => {
  it("só o Master lê e publica: anônimo 401, colaborador e admin comum 403", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      // Uma requisição por vez: o supertest fecha o servidor efêmero ao terminar.
      const get = await http()
        .get(`${OFERTA}/atual`)
        .set("Cookie", cookie ?? "");
      expect(get.status).toBe(esperado);
      const post = await http()
        .post(`${OFERTA}/versoes`)
        .set("Cookie", cookie ?? "")
        .send({});
      expect(post.status).toBe(esperado);
    }
  });

  it("a leitura mostra a última versão PUBLICADA (ignora rascunho) e esconde dado alheio", async () => {
    const v1 = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 1 },
    });
    const res = await atual().expect(200);
    expect(res.body.baseVersionId).toBe(v1.id);
    expect(res.body.baseVersionNumber).toBe(1);
    // A v2 de teste é rascunho não publicado: o próximo número a respeita.
    expect(res.body.nextVersionNumber).toBe(3);
    expect(res.body.pricing).toBeNull();
    expect(res.body.packages.plus[0]).toMatchObject({
      moduleKey: "flow.crm",
      limits: { openDeals: 100 },
    });
    expect(JSON.stringify(res.body)).not.toMatch(
      /secretQuota|"email"|"tenantId"/,
    );
    expect(
      (
        await http()
          .get(`${BASE}/ofertas/desconhecido/atual`)
          .set("Cookie", masterCookie)
      ).status,
    ).toBe(404);
  });

  it("publica a nova versão: preço internal_test, versão antiga e assinantes intactos, trilha com autor e motivo", async () => {
    const b = await base();
    const v1Antes = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: b.baseVersionId },
    });
    const bindingAntes = await prisma.saasOrganizationProduct.findFirstOrThrow({
      where: { organizationId: ativaId, productId },
    });

    const res = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      pricing: { plus: { monthlyCents: 4900, yearlyCents: 49000 } },
      limits: { plus: { "flow.crm": { openDeals: 250 } } },
    }).expect(200);
    expect(res.body).toMatchObject({ ok: true, versionNumber: 3 });
    expect(res.body.changes).toEqual([
      "etapa do preço: — → internal_test",
      "plus.mensal: — → 4900",
      "plus.anual: — → 49000",
      "plus.flow.crm.openDeals: 100 → 250",
    ]);

    const v3 = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 3 },
    });
    expect(v3.publishedAt).not.toBeNull();
    expect(v3.snapshot).toMatchObject({
      pricing: {
        stage: "internal_test",
        currency: "BRL",
        packages: { plus: { monthlyCents: 4900, yearlyCents: 49000 } },
      },
    });

    // A versão antiga é congelada e quem a contratou continua nela.
    const v1Depois = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: b.baseVersionId },
    });
    expect(JSON.stringify(v1Depois.snapshot)).toBe(
      JSON.stringify(v1Antes.snapshot),
    );
    const bindingDepois = await prisma.saasOrganizationProduct.findFirstOrThrow(
      {
        where: { organizationId: ativaId, productId },
      },
    );
    expect(bindingDepois.offerVersionId).toBe(bindingAntes.offerVersionId);

    // Inerte: nada foi liberado para o cadastro nem migrado.
    expect(await prisma.saasOfferRelease.count({ where: { productId } })).toBe(
      0,
    );

    const evento = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { type: "saas.offer_published", createdById: masterId },
      orderBy: { createdAt: "desc" },
    });
    expect(evento.metadata).toMatchObject({
      productKey: "erp_juridico",
      versionNumber: 3,
      reason: MOTIVO,
    });
  });

  it("versão-base desatualizada é 409, e a corrida entre dois publicadores deixa só um", async () => {
    const b = await base();
    const antes = await prisma.saasOfferVersion.count({ where: { productId } });
    const patch = (n: number) => ({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      limits: { free: { "flow.crm": { openDeals: n } } },
    });
    const [x, y] = await Promise.all([
      publicar(patch(11)),
      publicar(patch(12)),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      antes + 1,
    );

    // Repetir com a base antiga agora é 409.
    expect((await publicar(patch(13))).status).toBe(409);
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      antes + 1,
    );
  });

  it("recusa publicar sem mudança real", async () => {
    const b = await base();
    const atualOpen = b.packages.free![0]!.limits.openDeals;
    const res = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      limits: { free: { "flow.crm": { openDeals: atualOpen } } },
    });
    expect(res.status).toBe(400);
  });

  it("corpo estrito: stage, módulo/métrica/pacote inventados, preço inválido e motivo curto são 400", async () => {
    const b = await base();
    const ok = { baseVersionId: b.baseVersionId, reason: MOTIVO };
    const antes = await prisma.saasOfferVersion.count({ where: { productId } });
    const invalidos: object[] = [
      { ...ok },
      { ...ok, pricing: { plus: { monthlyCents: 100, stage: "approved" } } },
      { ...ok, pricing: { gold: { monthlyCents: 100 } } },
      { ...ok, pricing: { plus: { monthlyCents: 0 } } },
      { ...ok, pricing: { plus: { monthlyCents: 49.9 } } },
      { ...ok, pricing: { plus: { monthlyCents: 10_000_001 } } },
      { ...ok, limits: { plus: { "flow.novo": { openDeals: 1 } } } },
      { ...ok, limits: { plus: { "flow.crm": { metricaNova: 1 } } } },
      { ...ok, limits: { gold: { "flow.crm": { openDeals: 1 } } } },
      { ...ok, limits: { plus: { "flow.crm": { openDeals: -1 } } } },
      { ...ok, limits: { plus: { "flow.crm": { openDeals: 1.5 } } } },
      { ...ok, reason: "curto", pricing: { plus: { monthlyCents: 100 } } },
      {
        ...ok,
        modules: ["flow.novo"],
        pricing: { plus: { monthlyCents: 100 } },
      },
      {
        ...ok,
        snapshot: { packages: {} },
        pricing: { plus: { monthlyCents: 100 } },
      },
    ];
    for (const body of invalidos) {
      expect((await publicar(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      antes,
    );
  });

  // Bug-040: a borda recusava `free` nos planos do extra e os campos
  // `maxUnits`/`immediate` da 042.3, mesmo com o Essencial pago.
  it("extra no Essencial pago, com unidades e cobrança imediata, publica pela API", async () => {
    const b = await base();
    const extra = {
      stack: "add",
      moduleKey: "flow.crm",
      metric: "openDeals",
      amount: 5,
      packages: ["free", "plus"],
      monthlyCents: 1900,
      maxUnits: 4,
      immediate: true,
    };
    const antes = await prisma.saasOfferVersion.count({ where: { productId } });

    // Essencial gratuito: o núcleo recusa o extra nele, e nada grava.
    const gratuito = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      addons: { crm_extra: extra },
    });
    expect(gratuito.status).toBe(400);
    expect(JSON.stringify(gratuito.body)).toMatch(/Basic só com preço/);
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      antes,
    );

    const res = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      pricing: { free: { monthlyCents: 990 } },
      addons: { crm_extra: extra },
    }).expect(200);
    const nova = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: res.body.versionNumber },
    });
    expect(nova.snapshot).toMatchObject({
      pricing: {
        packages: { free: { monthlyCents: 990 } },
        addons: {
          crm_extra: {
            packages: ["free", "plus"],
            maxUnits: 4,
            immediate: true,
          },
        },
      },
    });
  });
});

// ── 019.4 — liga/desliga do cadastro Free ──────────────────────────────────

const CADASTRO = `${BASE}/ofertas/erp_juridico/cadastro`;
const alterar = (body: object, cookie = masterCookie) =>
  http().post(CADASTRO).set("Cookie", cookie).send(body);
const MOTIVO_CADASTRO = "Abrir o cadastro Free para o teste";
const liberacoes = () =>
  prisma.saasOfferRelease.count({
    where: { productId, channel: "signup_default" },
  });
// Feature-075.3: ligar o cadastro também libera a versão como alvo de migração.
const alvos = () =>
  prisma.saasOfferRelease.count({
    where: { productId, channel: "migration_target" },
  });

describe("Nest saas — cadastro Free: liga e desliga (019.4)", () => {
  it("só o Master lê e altera: anônimo 401, colaborador e admin comum 403", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      const get = await http()
        .get(CADASTRO)
        .set("Cookie", cookie ?? "");
      expect(get.status).toBe(esperado);
      const post = await http()
        .post(CADASTRO)
        .set("Cookie", cookie ?? "")
        .send({ action: "enable", reason: MOTIVO_CADASTRO });
      expect(post.status).toBe(esperado);
    }
    expect(await liberacoes()).toBe(0);
  });

  it("começa desligado e mostra a última versão publicada", async () => {
    const res = await http()
      .get(CADASTRO)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(res.body).toMatchObject({
      productKey: "erp_juridico",
      released: false,
      releasedVersionNumber: null,
    });
    expect(typeof res.body.serverEnabled).toBe("boolean");
    expect(res.body.latestVersionNumber).toBeGreaterThanOrEqual(1);
    expect(
      (
        await http()
          .get(`${BASE}/ofertas/desconhecido/cadastro`)
          .set("Cookie", masterCookie)
      ).status,
    ).toBe(404);
  });

  it("liga: libera a última versão publicada e repetir não grava de novo", async () => {
    const vinculoAntes = await prisma.saasOrganizationProduct.findFirstOrThrow({
      where: { organizationId: ativaId, productId },
    });
    const res = await alterar({
      action: "enable",
      reason: MOTIVO_CADASTRO,
    }).expect(200);
    expect(res.body).toMatchObject({ ok: true, changed: true });
    expect(res.body.view).toMatchObject({ released: true });
    expect(res.body.view.releasedVersionNumber).toBe(
      res.body.view.latestVersionNumber,
    );
    expect(await liberacoes()).toBe(1);
    expect(await alvos()).toBe(1);

    const repetido = await alterar({
      action: "enable",
      reason: MOTIVO_CADASTRO,
    }).expect(200);
    expect(repetido.body.changed).toBe(false);
    expect(await liberacoes()).toBe(1);
    expect(await alvos()).toBe(1);

    // quem já é Free/assinante não muda: o vínculo continua na versão congelada
    const vinculoDepois = await prisma.saasOrganizationProduct.findFirstOrThrow(
      {
        where: { organizationId: ativaId, productId },
      },
    );
    expect(vinculoDepois.offerVersionId).toBe(vinculoAntes.offerVersionId);
  });

  it("desliga: retira a liberação, repetir não grava e organizações existentes seguem", async () => {
    const res = await alterar({
      action: "disable",
      reason: "Fechar o cadastro Free do teste",
    }).expect(200);
    expect(res.body).toMatchObject({ changed: true });
    expect(res.body.view.released).toBe(false);
    expect(await liberacoes()).toBe(2);

    const repetido = await alterar({
      action: "disable",
      reason: "Fechar o cadastro Free do teste",
    }).expect(200);
    expect(repetido.body.changed).toBe(false);
    expect(await liberacoes()).toBe(2);
    // Fechar o cadastro não mexe no alvo de quem já assina.
    expect(await alvos()).toBe(1);
    // a organização ativa continua com o direito calculado
    const org = await http()
      .get(`${BASE}/organizacoes/${ativaId}`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(org.body.id).toBe(ativaId);
  });

  it("duas ligações simultâneas gravam uma só liberação", async () => {
    const outro = await pessoa("admin", { master: true });
    const antes = await liberacoes();
    const [a, b] = await Promise.all([
      setSignupAccess({
        productKey: "erp_juridico",
        actorId: masterId,
        action: "enable",
        reason: MOTIVO_CADASTRO,
      }),
      setSignupAccess({
        productKey: "erp_juridico",
        actorId: outro.id,
        action: "enable",
        reason: MOTIVO_CADASTRO,
      }),
    ]);
    expect([a.changed, b.changed].filter(Boolean)).toHaveLength(1);
    expect(await liberacoes()).toBe(antes + 1);
    await setSignupAccess({
      productKey: "erp_juridico",
      actorId: masterId,
      action: "disable",
      reason: "Limpar o estado do teste",
    });
  });

  it("corpo estrito: ação inválida, motivo curto e campo extra são 400 e nada grava", async () => {
    const antes = await liberacoes();
    for (const body of [
      {},
      { action: "enable" },
      { action: "ligar", reason: MOTIVO_CADASTRO },
      { action: "enable", reason: "curto" },
      { action: "enable", reason: MOTIVO_CADASTRO, offerVersionId: "outra" },
      {
        action: "enable",
        reason: MOTIVO_CADASTRO,
        channel: "migration_target",
      },
    ]) {
      expect((await alterar(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await liberacoes()).toBe(antes);
  });

  it("não mexe em cobrança: faturas e pagamentos intactos", async () => {
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

// ── 019.5 — membros e histórico da organização ─────────────────────────────

describe("Nest saas — organização: membros e histórico (019.5)", () => {
  it("só o Master lê: anônimo 401, colaborador e admin comum 403", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      for (const sufixo of ["membros", "historico"]) {
        const res = await http()
          .get(`${BASE}/organizacoes/${ativaId}/${sufixo}`)
          .set("Cookie", cookie ?? "");
        expect(res.status, sufixo).toBe(esperado);
      }
    }
  });

  it("id inválido ou inexistente é 404 e página inválida é 400", async () => {
    for (const sufixo of ["membros", "historico"]) {
      const invalido = await http()
        .get(`${BASE}/organizacoes/x/${sufixo}`)
        .set("Cookie", masterCookie);
      expect(invalido.status, sufixo).toBe(404);
      const inexistente = await http()
        .get(`${BASE}/organizacoes/${"c".repeat(25)}/${sufixo}`)
        .set("Cookie", masterCookie);
      expect(inexistente.status, sufixo).toBe(404);
    }
    const ruim = await http()
      .get(`${BASE}/organizacoes/${ativaId}/historico?page=0`)
      .set("Cookie", masterCookie);
    expect(ruim.status).toBe(400);
  });

  it("sem tenant próprio não há membros; com tenant lista nome, e-mail, papel e situação", async () => {
    const vazio = await http()
      .get(`${BASE}/organizacoes/${ativaId}/membros`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(vazio.body).toEqual([]);

    const tenant = await prisma.tenant.create({
      data: {
        slug: `${RUN}-tenant-membros`,
        name: `${RUN} tenant`,
        active: true,
        aiEnabled: false,
        aiAutoReplyEnabled: false,
        prospectScrapeEnabled: false,
      },
    });
    const titular = await prisma.user.create({
      data: {
        email: `${randomUUID()}@saas-membros.test`,
        password: "x",
        name: "Titular Teste",
        role: "colaborador",
        kind: "HUMAN",
        spaces: [],
      },
    });
    try {
      await prisma.tenantMembership.create({
        data: { tenantId: tenant.id, userId: titular.id, role: "owner" },
      });
      await prisma.saasOrganization.update({
        where: { id: ativaId },
        data: { tenantId: tenant.id },
      });
      const res = await http()
        .get(`${BASE}/organizacoes/${ativaId}/membros`)
        .set("Cookie", masterCookie)
        .expect(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        name: "Titular Teste",
        role: "owner",
        active: true,
        isOwner: true,
      });
      expect(Object.keys(res.body[0]).sort()).toEqual([
        "active",
        "email",
        "isOwner",
        "joinedAt",
        "name",
        "role",
      ]);
      // não vaza hash de senha nem id interno
      expect(JSON.stringify(res.body)).not.toMatch(/password|"id"|tenantId/);
    } finally {
      await prisma.saasOrganization.update({
        where: { id: ativaId },
        data: { tenantId: null },
      });
      await prisma.tenantMembership.deleteMany({
        where: { tenantId: tenant.id },
      });
      await prisma.tenant.delete({ where: { id: tenant.id } });
      await prisma.user.delete({ where: { id: titular.id } });
    }
  });

  it("o histórico traz as concessões, mais novas primeiro, sem payload cru", async () => {
    const res = await http()
      .get(`${BASE}/organizacoes/${ativaId}/historico`)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, hasMore: false });
    const labels = res.body.items.map((i: { label: string }) => i.label);
    expect(labels).toContain("Pacote concedido ou encerrado");
    expect(labels).toContain("Complemento concedido");
    const datas = res.body.items.map((i: { at: string }) => Date.parse(i.at));
    expect([...datas].sort((a, b) => b - a)).toEqual(datas);
    expect(Object.keys(res.body.items[0]).sort()).toEqual([
      "actorName",
      "at",
      "id",
      "label",
      "source",
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(
      /payload|moduleSnapshot|actorId/,
    );
  });

  it("organização encerrada não mostra o histórico da outra", async () => {
    const a = await http()
      .get(`${BASE}/organizacoes/${ativaId}/historico`)
      .set("Cookie", masterCookie)
      .expect(200);
    const b = await http()
      .get(`${BASE}/organizacoes/${encerradaId}/historico`)
      .set("Cookie", masterCookie)
      .expect(200);
    const idsA = new Set(a.body.items.map((i: { id: string }) => i.id));
    for (const item of b.body.items as { id: string }[]) {
      expect(idsA.has(item.id)).toBe(false);
    }
  });
});

// ── 020.2 — métricas financeiras do SaaS ───────────────────────────────────

const FINANCEIRO = `${BASE}/financeiro`;

describe("Nest saas — financeiro: MRR, churn e inadimplência (020.2)", () => {
  it("só o Master lê: anônimo 401, colaborador e admin comum 403", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const res = await http()
        .get(FINANCEIRO)
        .set("Cookie", cookie ?? "");
      expect(res.status).toBe(cookie ? 403 : 401);
    }
  });

  it("calcula o MRR de ponta a ponta: preço da versão × concessão simulada, com o selo Simulado", async () => {
    const antes = (
      await http().get(FINANCEIRO).set("Cookie", masterCookie).expect(200)
    ).body;

    // Publica uma versão COM preço (pela rota real) e concede Plus a uma organização nova nela.
    const b = await base();
    const publicada = await publicar({
      baseVersionId: b.baseVersionId,
      reason: "Preço de teste para as métricas",
      pricing: { plus: { monthlyCents: 6100, yearlyCents: 61000 } },
    }).expect(200);
    const created = await prisma.$transaction(async (tx) => {
      const org = await provisionFreeOrganization(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        name: `${RUN} financeiro`,
        productKey: "erp_juridico",
        offerVersionId: publicada.body.versionId,
        idempotencyKey: `${RUN}-financeiro`,
        now: new Date(),
      });
      await assignSimulatedPackage(tx, {
        scope: AuthorizedOrganizationScope.fromLoadedRow({
          id: org.organizationId,
        }),
        productKey: "erp_juridico",
        packageCode: "plus",
        standing: "active",
        periodEndsAt: null,
      });
      return org.organizationId;
    });

    const depois = (
      await http().get(FINANCEIRO).set("Cookie", masterCookie).expect(200)
    ).body;
    expect(depois.mrrCents - antes.mrrCents).toBe(6100);
    expect(depois.arrCents).toBe(depois.mrrCents * 12);
    expect(depois.simulated).toBe(true);
    const linha = depois.revenuePerOrganization.find(
      (r: { organizationId: string }) => r.organizationId === created,
    );
    expect(linha).toMatchObject({
      monthlyCents: 6100,
      packageCode: "plus",
      simulated: true,
    });
    expect(depois.byPackage.plus.count - antes.byPackage.plus.count).toBe(1);
    expect(depois.aiCostCents).toBe(0);
    expect(depois.marginPercent).toBeNull();
  });

  it("não expõe dado pessoal nem id de assinatura e não mexe em cobrança", async () => {
    const res = await http()
      .get(FINANCEIRO)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(
      /"email"|password|tenantId|idempotencyKey/,
    );
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

// ── Feature-078 — convênios ────────────────────────────────────────────────

describe("Nest saas — convênios (078)", () => {
  const CONVENIOS = `${BASE}/convenios`;
  const id = "c".repeat(25);

  it("toda rota exige Master com 2FA", async () => {
    const admin = await pessoa("admin");
    for (const [cookie, esperado] of [
      [undefined, 401],
      [admin.cookie, 403],
    ] as const) {
      const set = { Cookie: cookie ?? "" };
      // Em série: o servidor de teste do supertest não aceita paralelas.
      const status = [
        (await http().get(CONVENIOS).set(set)).status,
        (await http().post(CONVENIOS).set(set).send({})).status,
        (await http().patch(`${CONVENIOS}/${id}`).set(set).send({})).status,
        (await http().get(`${CONVENIOS}/adesoes`).set(set)).status,
      ];
      for (const acao of ["conferir", "aprovar", "rejeitar", "beneficio"]) {
        const url = `${CONVENIOS}/adesoes/${id}/${acao}`;
        status.push((await http().post(url).set(set).send({})).status);
      }
      expect(status).toEqual(Array(8).fill(esperado));
    }
  });

  it("Master lista; corpo inválido é 400 e adesão inexistente é 404", async () => {
    const res = await http()
      .get(CONVENIOS)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(res.body).toMatchObject({ items: expect.any(Array) });
    await http()
      .post(CONVENIOS)
      .set("Cookie", masterCookie)
      .send({ code: "PARCEIRO", partnerName: "Parceiro", rules: [] })
      .expect(400);
    await http()
      .post(`${CONVENIOS}/adesoes/${id}/conferir`)
      .set("Cookie", masterCookie)
      .send({ oab: "1" })
      .expect(404);
  });
});

// ── 020.4 — cupons de desconto de plano ────────────────────────────────────

const CUPONS = `${BASE}/cupons`;
const CODIGO = (sufixo: string) => `${RUN.toUpperCase()}${sufixo}`;
const cupom = (over: object = {}) => ({
  code: CODIGO("A"),
  discountType: "PERCENT",
  discountValue: 20,
  ...over,
});
const criarCupom = (body: object, cookie = masterCookie) =>
  http().post(CUPONS).set("Cookie", cookie).send(body);

describe("Nest saas — cupons (020.4)", () => {
  it("só o Master: anônimo 401, colaborador e admin comum 403, e nada é gravado", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      expect(
        (
          await http()
            .get(CUPONS)
            .set("Cookie", cookie ?? "")
        ).status,
      ).toBe(esperado);
      expect((await criarCupom(cupom(), cookie ?? "")).status).toBe(esperado);
      const simular = await http()
        .post(`${CUPONS}/simular`)
        .set("Cookie", cookie ?? "")
        .send({});
      expect(simular.status).toBe(esperado);
    }
    expect(
      await prisma.saasCoupon.count({
        where: { code: { startsWith: RUN.toUpperCase() } },
      }),
    ).toBe(0);
  });

  it("cria com o código em maiúsculas, o autor e os padrões; código repetido é 409", async () => {
    const res = await criarCupom(
      cupom({ code: CODIGO("a").toLowerCase() }),
    ).expect(201);
    expect(res.body).toMatchObject({
      code: CODIGO("A"),
      discountType: "PERCENT",
      discountValue: 20,
      durationCycles: 1,
      status: "ACTIVE",
      usageCount: 0,
    });
    const db = await prisma.saasCoupon.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(db.createdById).toBeTruthy();
    expect((await criarCupom(cupom())).status).toBe(409);
  });

  it("corpo estrito: percentual fora de 1–90, campo extra e código curto são 400 e nada grava", async () => {
    const antes = await prisma.saasCoupon.count();
    for (const extra of [
      { discountValue: 95 },
      { usageCount: 99 },
      { tenantId: "outro" },
      { code: "ab" },
      { packages: ["basico"] },
      { durationCycles: 0 },
    ]) {
      const res = await criarCupom(cupom({ code: CODIGO("X"), ...extra }));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(await prisma.saasCoupon.count()).toBe(antes);
  });

  it("edição parcial preserva o resto; o limite não pode ficar abaixo dos usos", async () => {
    const criado = await criarCupom(
      cupom({
        code: CODIGO("P"),
        packages: ["plus"],
        durationCycles: 3,
        usageLimit: 10,
      }),
    ).expect(201);
    const res = await http()
      .patch(`${CUPONS}/${criado.body.id}`)
      .set("Cookie", masterCookie)
      .send({ status: "PAUSED" })
      .expect(200);
    expect(res.body).toMatchObject({
      status: "PAUSED",
      packages: ["plus"],
      durationCycles: 3,
      usageLimit: 10,
      discountValue: 20,
    });

    await prisma.saasCoupon.update({
      where: { id: criado.body.id },
      data: { usageCount: 4 },
    });
    const abaixo = await http()
      .patch(`${CUPONS}/${criado.body.id}`)
      .set("Cookie", masterCookie)
      .send({ usageLimit: 3 });
    expect(abaixo.status).toBe(400);
    const codigoUsado = await http()
      .patch(`${CUPONS}/${criado.body.id}`)
      .set("Cookie", masterCookie)
      .send({ code: CODIGO("Q") });
    expect(codigoUsado.status).toBe(400); // já usado: o código não muda
  });

  it("apagar é soft delete: some da lista, libera o código e o registro fica", async () => {
    const criado = await criarCupom(cupom({ code: CODIGO("D") })).expect(201);
    await http()
      .delete(`${CUPONS}/${criado.body.id}`)
      .set("Cookie", masterCookie)
      .expect(204);
    const db = await prisma.saasCoupon.findUniqueOrThrow({
      where: { id: criado.body.id },
    });
    expect(db.deletedAt).not.toBeNull();
    const lista = await http()
      .get(CUPONS)
      .set("Cookie", masterCookie)
      .expect(200);
    expect(lista.body.items.map((i: { id: string }) => i.id)).not.toContain(
      criado.body.id,
    );
    // o código volta a ficar livre
    await criarCupom(cupom({ code: CODIGO("D") })).expect(201);
    expect(
      (
        await http()
          .delete(`${CUPONS}/${criado.body.id}`)
          .set("Cookie", masterCookie)
      ).status,
    ).toBe(404);
  });

  it("simula com o PREÇO DA OFERTA PUBLICADA e recusa pelo motivo certo", async () => {
    const preco = (await base()).pricing as {
      packages: { plus: { monthlyCents: number } };
    };
    const mensal = preco.packages.plus.monthlyCents;
    await criarCupom(
      cupom({
        code: CODIGO("S"),
        discountValue: 25,
        durationCycles: 2,
        packages: ["plus"],
      }),
    ).expect(201);
    const simular = (body: object) =>
      http().post(`${CUPONS}/simular`).set("Cookie", masterCookie).send(body);
    const escolha = {
      code: CODIGO("s").toLowerCase(),
      productKey: "erp_juridico",
      packageCode: "plus",
      billingCycle: "monthly",
    };

    const ok = await simular(escolha).expect(200);
    expect(ok.body).toEqual({
      ok: true,
      baseCents: mensal,
      discountCents: Math.round(mensal * 0.25),
      finalCents: mensal - Math.round(mensal * 0.25),
      durationCycles: 2,
    });

    const outroPlano = await simular({
      ...escolha,
      packageCode: "premium",
    }).expect(200);
    expect(outroPlano.body).toMatchObject({
      ok: false,
      reason: "PACKAGE_NOT_ELIGIBLE",
    });
    const inexistente = await simular({
      ...escolha,
      code: CODIGO("NAO"),
    }).expect(200);
    expect(inexistente.body).toMatchObject({
      ok: false,
      reason: "NOT_FOUND",
      message: "Cupom não encontrado.",
    });
    // o corpo não escolhe valor
    expect((await simular({ ...escolha, amountCents: 1 })).status).toBe(400);
  });

  it("não mexe em cobrança nem em assinatura", async () => {
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

// ── 022.2 — rascunho, comparação, preço comercial e vigência ──────────────

const RASCUNHO = `${OFERTA}/rascunho`;
const salvarRascunho = (body: object, cookie = masterCookie) =>
  http().put(RASCUNHO).set("Cookie", cookie).send(body);
const lerRascunho = (cookie = masterCookie) =>
  http().get(RASCUNHO).set("Cookie", cookie);
const publicarRascunho = (body: object = {}, cookie = masterCookie) =>
  http().post(`${RASCUNHO}/publicar`).set("Cookie", cookie).send(body);
const PRECO_COMERCIAL = {
  plus: { monthlyCents: 7900, yearlyCents: 79000 },
  premium: { monthlyCents: 14900 },
};

describe("Nest saas — oferta comercial: rascunho e publicação (022.2)", () => {
  it("só o Master usa o rascunho: anônimo 401, colaborador e admin comum 403", async () => {
    const colab = await pessoa("colaborador");
    const admin = await pessoa("admin");
    for (const cookie of [undefined, colab.cookie, admin.cookie]) {
      const esperado = cookie ? 403 : 401;
      expect(
        (
          await http()
            .get(RASCUNHO)
            .set("Cookie", cookie ?? "")
        ).status,
      ).toBe(esperado);
      expect(
        (
          await http()
            .put(RASCUNHO)
            .set("Cookie", cookie ?? "")
            .send({})
        ).status,
      ).toBe(esperado);
      expect(
        (
          await http()
            .get(`${OFERTA}/versoes`)
            .set("Cookie", cookie ?? "")
        ).status,
      ).toBe(esperado);
    }
  });

  it("rascunho não tem efeito: não cria versão nem liberação", async () => {
    const b = await base();
    const versoesAntes = await prisma.saasOfferVersion.count({
      where: { productId },
    });
    const liberacoesAntes = await prisma.saasOfferRelease.count({
      where: { productId },
    });
    await salvarRascunho({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      stage: "approved",
      pricing: PRECO_COMERCIAL,
    }).expect(200);
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      versoesAntes,
    );
    expect(await prisma.saasOfferRelease.count({ where: { productId } })).toBe(
      liberacoesAntes,
    );
    const lido = (await lerRascunho().expect(200)).body;
    expect(lido.draft).toMatchObject({
      baseVersionId: b.baseVersionId,
      stage: "approved",
    });
    expect(lido.comparison).toMatchObject({
      stageAfter: "approved",
      stale: false,
    });
    expect(lido.comparison.changes).toEqual(
      expect.arrayContaining([
        expect.stringContaining("plus.mensal"),
        expect.stringContaining("etapa do preço"),
      ]),
    );
    // a comparação conta quem fica na versão antiga (D28)
    expect(lido.comparison.organizationsOnBase).toBeGreaterThanOrEqual(0);
  });

  it("rascunho que não publicaria é recusado ao salvar", async () => {
    const b = await base();
    // aprovado sem Premium: preço comercial exige os dois
    const semPremium = await salvarRascunho({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      stage: "approved",
      pricing: { plus: { monthlyCents: 7900 } },
    });
    expect(semPremium.status).toBeGreaterThanOrEqual(400);
    const velha = await salvarRascunho({
      baseVersionId: "versao-que-nao-e-a-ultima",
      reason: MOTIVO,
      pricing: { plus: { monthlyCents: 7900 } },
    });
    expect(velha.status).toBe(409);
  });

  it("preço comercial sem confirmação não publica; com confirmação publica e preserva a versão antiga", async () => {
    const b = await base();
    const antes = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: b.baseVersionId },
    });
    await salvarRascunho({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      stage: "approved",
      pricing: PRECO_COMERCIAL,
    }).expect(200);

    const semConfirmar = await publicarRascunho({});
    expect(semConfirmar.status).toBeGreaterThanOrEqual(400);
    const proxima = b.nextVersionNumber;
    expect(
      await prisma.saasOfferVersion.count({
        where: { productId, versionNumber: proxima },
      }),
    ).toBe(0);

    const ok = await publicarRascunho({ confirmCommercial: true }).expect(200);
    expect(ok.body).toMatchObject({ ok: true, versionNumber: proxima });
    const nova = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: proxima },
    });
    expect(nova.snapshot).toMatchObject({
      pricing: { stage: "approved", packages: PRECO_COMERCIAL },
    });
    const depois = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: b.baseVersionId },
    });
    expect(JSON.stringify(depois.snapshot)).toBe(
      JSON.stringify(antes.snapshot),
    );
    expect((await lerRascunho().expect(200)).body.draft).toBeNull();
    const evento = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { type: "saas.offer_published", createdById: masterId },
      orderBy: { createdAt: "desc" },
    });
    expect(evento.metadata).toMatchObject({
      stage: "approved",
      commercialConfirmed: true,
    });
  });

  it("versão aprovada não vira teste nem muda preço sem nova confirmação", async () => {
    const b = await base();
    const preco = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      pricing: { plus: { monthlyCents: 1000 } },
    });
    expect(preco.status).toBeGreaterThanOrEqual(400);
    const voltar = await publicar({
      baseVersionId: b.baseVersionId,
      reason: MOTIVO,
      stage: "internal_test",
    });
    expect(voltar.status).toBeGreaterThanOrEqual(400);
  });

  it("histórico lista as versões com etapa, preço e quem está em cada uma", async () => {
    const res = await http()
      .get(`${OFERTA}/versoes`)
      .set("Cookie", masterCookie)
      .expect(200);
    const versions = res.body.versions as {
      versionNumber: number;
      stage: string | null;
      prices: { plus: number | null };
      organizations: number;
    }[];
    const comercial = versions.find((v) => v.stage === "approved");
    expect(comercial?.prices.plus).toBe(7900);
    expect(
      versions.find((v) => v.versionNumber === 1)?.organizations,
    ).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(versions)).not.toContain("secretQuota");
  });

  it("liberar preço aprovado exige confirmação; com vigência futura só vale na data", async () => {
    const liberacoesAntes = await prisma.saasOfferRelease.count({
      where: { productId },
    });
    const semConfirmar = await alterar({
      action: "enable",
      reason: MOTIVO_CADASTRO,
    });
    expect(semConfirmar.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.saasOfferRelease.count({ where: { productId } })).toBe(
      liberacoesAntes,
    );

    const futuro = new Date(Date.now() + 2 * DAY).toISOString();
    await alterar({
      action: "enable",
      reason: MOTIVO_CADASTRO,
      confirmCommercial: true,
      effectiveFrom: futuro,
    }).expect(200);
    const view = (
      await http().get(CADASTRO).set("Cookie", masterCookie).expect(200)
    ).body;
    // agendada: ainda não vale para o cadastro
    expect(view.releasedVersionNumber).not.toBe(view.latestVersionNumber);

    const linha = await prisma.saasOfferRelease.findFirstOrThrow({
      where: { productId },
      orderBy: { seq: "desc" },
    });
    expect(linha.effectiveFrom?.toISOString()).toBe(futuro);

    const { currentSignupRelease } =
      await import("@backend/lib/saas-catalog/release");
    const depois = await currentSignupRelease(
      prisma,
      "erp_juridico",
      new Date(Date.now() + 3 * DAY),
    );
    expect(depois?.offerVersionId).toBe(linha.offerVersionId);
  });
});

describe("Nest saas — fonte pública única da oferta (022.3)", () => {
  it("o preço público vem da liberação vigente: agendada só aparece na data e bate com o histórico", async () => {
    const { getPublicOffer } =
      await import("@backend/lib/saas-catalog/public-offer");
    const agora = await getPublicOffer(prisma, "erp_juridico");
    // a liberação comercial está agendada para o futuro: hoje não há valor público
    expect(
      agora?.packages.find((p) => p.code === "plus")?.monthlyCents,
    ).not.toBe(7900);

    const depois = await getPublicOffer(
      prisma,
      "erp_juridico",
      new Date(Date.now() + 3 * DAY),
    );
    expect(depois).not.toBeNull();
    const plus = depois!.packages.find((p) => p.code === "plus")!;
    expect(plus.monthlyCents).toBe(7900);
    expect(
      depois!.packages.find((p) => p.code === "premium")!.monthlyCents,
    ).toBe(14900);
    // mesma versão que o histórico marca como a do cadastro (na data)
    const linha = await prisma.saasOfferRelease.findFirstOrThrow({
      where: { productId },
      orderBy: { seq: "desc" },
      include: { offerVersion: true },
    });
    expect(depois!.versionNumber).toBe(linha.offerVersion.versionNumber);
    // nada interno vaza
    expect(JSON.stringify(depois)).not.toMatch(
      /snapshot|secretQuota|versionId/,
    );
  });
});
