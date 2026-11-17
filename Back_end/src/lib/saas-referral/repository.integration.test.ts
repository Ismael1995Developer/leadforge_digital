/**
 * Indicações e afiliados (Feature-021.6): atribuição no cadastro, conversão
 * idempotente, recompensa e comissão. O livro financeiro não se monta em
 * fixture: o valor da primeira cobrança entra por injeção, e a concessão do
 * complemento é verificada por mock (ela tem teste próprio).
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/saas-catalog/admin-grants", () => ({
  adminGrantAddon: vi.fn(async () => ({ id: "grant-1", created: true })),
}));

import { prisma } from "@backend/lib/prisma";
import { adminGrantAddon } from "@backend/lib/saas-catalog/admin-grants";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "@backend/lib/saas-signup/key";
import {
  attributeSignup,
  createAffiliate,
  getFlowReferral,
  getOrCreateOrganizationCode,
  linkAttributionToOrganization,
  processConversions,
  registerReferralClick,
} from "./repository";
import { trackReferralClick } from "./click";
import { upsertProgram } from "./growth";
import { onChargePaid, onChargeReversed } from "./hooks";

/** Dados do cadastro que o antifraude lê (Feature-038.1). */
const ATTR = (userId: string, productKey = "leadforge_flow") => ({
  email: `${userId}@indicado.test`,
  productKey,
});

/** Dependências injetadas: o livro financeiro não se monta em fixture. */
const PAID = (amountCents: number) => ({
  paidLookup: async () => ({
    chargeId: "ch-injetada",
    amountCents,
    paidAt: null,
  }),
  chargeLookup: async () => ({ status: "paid", amountCents }),
});

const RUN = `rf${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];
const userIds: string[] = [];

async function org() {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId },
  });
  orgIds.push(o.id);
  return o.id;
}

async function user() {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: RUN,
      role: "colaborador",
      kind: "HUMAN",
    },
  });
  userIds.push(u.id);
  return u.id;
}

/** Provisão mínima: liga o usuário indicado à organização dele. */
async function provision(
  userId: string,
  organizationId: string,
  signupProductKey: string = SIGNUP_PRODUCT_KEY,
) {
  // Produto e versão próprios: o banco do CI não traz o catálogo semeado.
  const product = await prisma.saasProduct.upsert({
    where: { key: `${RUN}-produto` },
    create: { key: `${RUN}-produto`, name: RUN },
    update: {},
  });
  const version = await prisma.saasOfferVersion.upsert({
    where: {
      productId_versionNumber: { productId: product.id, versionNumber: 1 },
    },
    create: {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: false,
      snapshot: {},
    },
    update: {},
  });
  await prisma.saasProvision.create({
    data: {
      idempotencyKey: provisionIdempotencyKey(userId, signupProductKey),
      organizationId,
      productId: product.id,
      offerVersionId: version.id,
    },
  });
}

afterAll(async () => {
  await prisma.saasAffiliateCommission.deleteMany({
    where: { attribution: { referredUserId: { in: userIds } } },
  });
  await prisma.saasCreditLedgerEntry.deleteMany({
    where: { wallet: { organizationId: { in: orgIds } } },
  });
  await prisma.saasCreditWallet.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasReferralAttribution.deleteMany({
    where: { referredUserId: { in: userIds } },
  });
  await prisma.$transaction(async (tx) => {
    // A provisão é imutável fora da manutenção (trava do banco).
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
    await tx.saasProvision.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.saasOfferVersion.deleteMany({
      where: { product: { key: `${RUN}-produto` } },
    });
    await tx.saasProduct.deleteMany({ where: { key: `${RUN}-produto` } });
  });
  await prisma.saasReferralCode.deleteMany({
    where: {
      OR: [
        { organizationId: { in: orgIds } },
        { affiliateEmail: { endsWith: `@${RUN}.test` } },
      ],
    },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("indicações e afiliados (021.6)", () => {
  it("um código por organização, mesmo com chamadas simultâneas", async () => {
    const o = await org();
    const codes = await Promise.all([
      getOrCreateOrganizationCode(prisma, o),
      getOrCreateOrganizationCode(prisma, o),
      getOrCreateOrganizationCode(prisma, o),
    ]);
    expect(new Set(codes).size).toBe(1);
    expect(
      await prisma.saasReferralCode.count({ where: { organizationId: o } }),
    ).toBe(1);
  });

  it("código desconhecido ou desativado não atribui; válido atribui uma vez", async () => {
    const o = await org();
    const code = await getOrCreateOrganizationCode(prisma, o);
    const u1 = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code: "ZZZZZZZZ", userId: u1, ...ATTR(u1) }),
    );
    const count = (id: string) =>
      prisma.saasReferralAttribution.count({ where: { referredUserId: id } });
    expect(await count(u1)).toBe(0);
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u1, ...ATTR(u1) }),
    );
    expect(await count(u1)).toBe(1);
    expect(await getFlowReferral(prisma, o)).toMatchObject({
      code,
      referred: 1,
      converted: 0,
    });

    await prisma.saasReferralCode.updateMany({
      where: { code },
      data: { active: false },
    });
    const u2 = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u2, ...ATTR(u2) }),
    );
    // Feature-038.1: o código desativado deixa a recusa registrada.
    const rejected = await prisma.saasReferralAttribution.findUnique({
      where: { referredUserId: u2 },
    });
    expect(rejected).toMatchObject({
      status: "REJECTED",
      rejectReason: "CODE_INACTIVE",
    });
    expect(await getFlowReferral(prisma, o)).toMatchObject({ referred: 1 });
  });

  it("só converte depois do primeiro pagamento; recompensa e conversão acontecem uma vez", async () => {
    vi.mocked(adminGrantAddon).mockClear();
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await provision(u, referred);
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
    );

    const now = new Date("2026-11-11T12:00:00Z");
    const semPagar = await processConversions(prisma, now, {
      paidLookup: async () => null,
    });
    expect(semPagar.converted).toBe(0);
    expect(adminGrantAddon).not.toHaveBeenCalled();

    const pagou = PAID(9900);
    await Promise.all([
      processConversions(prisma, now, pagou),
      processConversions(prisma, now, pagou),
    ]);
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("APPROVED");
    expect(row.rewardGrantId).toBe("grant-1");
    expect(adminGrantAddon).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: referrer,
        stack: "add",
        metric: "users",
        idempotencyKey: `referral:${row.id}`,
      }),
    );
    // Rodar de novo não converte nem concede outra vez.
    const antes = vi.mocked(adminGrantAddon).mock.calls.length;
    const outra = await processConversions(prisma, now, pagou);
    expect(outra.converted).toBe(0);
    expect(vi.mocked(adminGrantAddon).mock.calls.length).toBe(antes);
  });

  it("afiliado: comissão em pontos-base registrada a pagar", async () => {
    const referred = await org();
    const aff = await createAffiliate(prisma, {
      name: `Afiliado ${RUN}`,
      email: `a@${RUN}.test`,
      commissionBps: 1000,
    });
    const u = await user();
    await provision(u, referred);
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code: aff.code, userId: u, ...ATTR(u) }),
    );
    await processConversions(prisma, new Date(), PAID(9900));
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("APPROVED");
    expect(row.commissionCents).toBe(990);
    expect(row.rewardGrantId).toBeNull();
  });

  it("Bug-034: cadastro do LegisPro também converte (a provisão usa o produto do rascunho)", async () => {
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await provision(u, referred, "erp_juridico");
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
    );

    const out = await processConversions(prisma, new Date(), PAID(5990));
    expect(out.converted).toBeGreaterThanOrEqual(1);
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("APPROVED");
  });
});

describe("Feature-038.1: antifraude, cliques, ligação e ganchos", () => {
  const NOW = new Date("2026-11-17T12:00:00Z");

  async function attribution(userId: string) {
    return prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: userId },
    });
  }

  it("recusa a autoindicação de quem já é da organização que indica", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const owner = await prisma.user.findFirstOrThrow({
      where: { id: await user() },
    });
    const orgRow = await prisma.saasOrganization.findUniqueOrThrow({
      where: { id: referrer },
      select: { tenantId: true },
    });
    await prisma.tenantMembership.create({
      data: { tenantId: orgRow.tenantId!, userId: owner.id },
    });
    const newcomer = await user();
    // Mesma pessoa, e-mail com etiqueta: continua sendo a mesma caixa.
    const [local, domain] = owner.email.split("@");
    await prisma.$transaction((tx) =>
      attributeSignup(tx, {
        code,
        userId: newcomer,
        email: `${local}+nova@${domain}`,
        productKey: "leadforge_flow",
      }),
    );
    expect(await attribution(newcomer)).toMatchObject({
      status: "REJECTED",
      rejectReason: "SELF_REFERRAL",
    });
    expect(await getFlowReferral(prisma, referrer)).toMatchObject({
      referred: 0,
    });
  });

  it("segura o excesso de atribuições do mesmo código em 24 h", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const row = await prisma.saasReferralCode.findUniqueOrThrow({
      where: { code },
    });
    for (let i = 0; i < 25; i++) {
      await prisma.saasReferralAttribution.create({
        data: { codeId: row.id, referredUserId: await user() },
      });
    }
    const extra = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: extra, ...ATTR(extra) }),
    );
    expect(await attribution(extra)).toMatchObject({
      status: "REJECTED",
      rejectReason: "RATE_LIMITED",
    });
  });

  it("programa desativado do produto recusa a indicação", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    await upsertProgram(prisma, "erp_juridico", {
      active: false,
      rewardType: "CREDIT_FIXED",
      rewardAmount: 1000,
      rewardMonths: null,
      validationDays: 7,
      maxRewardsPerReferrer: null,
      affiliateCommissionBps: null,
    });
    try {
      const u = await user();
      await prisma.$transaction((tx) =>
        attributeSignup(tx, {
          code,
          userId: u,
          ...ATTR(u, "erp_juridico"),
        }),
      );
      expect(await attribution(u)).toMatchObject({
        status: "REJECTED",
        rejectReason: "PROGRAM_INACTIVE",
        productKey: "erp_juridico",
      });
    } finally {
      await prisma.saasGrowthProgram.deleteMany({
        where: { productKey: "erp_juridico" },
      });
    }
  });

  it("conta acessos por dia sem dado pessoal; código desconhecido ou inativo não conta", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    expect(await registerReferralClick(prisma, code, NOW)).toBe(true);
    expect(await registerReferralClick(prisma, code, NOW)).toBe(true);
    expect(await registerReferralClick(prisma, "ZZZZZZZZ", NOW)).toBe(false);
    const row = await prisma.saasReferralCode.findUniqueOrThrow({
      where: { code },
    });
    const clicks = await prisma.saasReferralClick.findMany({
      where: { codeId: row.id },
    });
    expect(clicks).toHaveLength(1);
    expect(clicks[0].count).toBe(2);
    await prisma.saasReferralCode.update({
      where: { id: row.id },
      data: { active: false },
    });
    expect(await registerReferralClick(prisma, code, NOW)).toBe(false);
  });

  it("trackReferralClick devolve o código normalizado só quando vale", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    expect(await trackReferralClick(code.toLowerCase())).toBe(code);
    expect(await trackReferralClick("invalido!")).toBeNull();
    expect(await trackReferralClick(undefined)).toBeNull();
    expect(await trackReferralClick("ZZZZZZZZ")).toBeNull();
  });

  it("liga a organização; a mesma organização de quem indica é recusada", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
    );
    await linkAttributionToOrganization(prisma, {
      userId: u,
      organizationId: referrer,
    });
    expect(await attribution(u)).toMatchObject({
      organizationId: referrer,
      status: "REJECTED",
      rejectReason: "SAME_ORGANIZATION",
    });

    const referred = await org();
    const u2 = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u2, ...ATTR(u2) }),
    );
    await linkAttributionToOrganization(prisma, {
      userId: u2,
      organizationId: referred,
    });
    // Repetir não muda nada.
    await linkAttributionToOrganization(prisma, {
      userId: u2,
      organizationId: referred,
    });
    expect(await attribution(u2)).toMatchObject({
      organizationId: referred,
      status: "PENDING",
    });
  });

  it("pagamento confirmado torna elegível uma vez; o replay não muda nada", async () => {
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u, "erp_juridico") }),
    );
    await linkAttributionToOrganization(prisma, {
      userId: u,
      organizationId: referred,
    });
    await upsertProgram(prisma, "erp_juridico", {
      active: true,
      rewardType: "CREDIT_FIXED",
      rewardAmount: 1000,
      rewardMonths: null,
      validationDays: 7,
      maxRewardsPerReferrer: null,
      affiliateCommissionBps: null,
    });
    try {
      const paid = { organizationId: referred, chargeId: "ch-1", now: NOW };
      await Promise.all([
        prisma.$transaction((tx) => onChargePaid(tx, paid)),
        prisma.$transaction((tx) => onChargePaid(tx, paid)),
      ]);
      const first = await attribution(u);
      expect(first.status).toBe("ELIGIBLE");
      expect(first.chargeId).toBe("ch-1");
      expect(first.eligibleAt?.toISOString()).toBe(NOW.toISOString());
      expect(first.validationEndsAt?.toISOString()).toBe(
        "2026-11-24T12:00:00.000Z",
      );
      // Segundo pagamento (outra cobrança) não reabre nem troca a cobrança.
      await prisma.$transaction((tx) =>
        onChargePaid(tx, {
          organizationId: referred,
          chargeId: "ch-2",
          now: new Date("2026-12-17T12:00:00Z"),
        }),
      );
      expect((await attribution(u)).chargeId).toBe("ch-1");
    } finally {
      await prisma.saasGrowthProgram.deleteMany({
        where: { productKey: "erp_juridico" },
      });
    }
  });

  it("estorno antes da aprovação cancela; depois da aprovação desfaz o benefício", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const mk = async (chargeId: string) => {
      const referred = await org();
      const u = await user();
      await prisma.$transaction((tx) =>
        attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
      );
      await linkAttributionToOrganization(prisma, {
        userId: u,
        organizationId: referred,
      });
      await prisma.$transaction((tx) =>
        onChargePaid(tx, { organizationId: referred, chargeId, now: NOW }),
      );
      return { u, referred };
    };

    const a = await mk("ch-a");
    const r1 = await prisma.$transaction((tx) =>
      onChargeReversed(tx, { organizationId: a.referred, chargeId: "ch-a" }),
    );
    expect(r1).toEqual({ canceled: true, alreadyApproved: false });
    expect((await attribution(a.u)).status).toBe("CANCELED");
    // Repetir o estorno é inofensivo.
    const r2 = await prisma.$transaction((tx) =>
      onChargeReversed(tx, { organizationId: a.referred, chargeId: "ch-a" }),
    );
    expect(r2).toEqual({ canceled: false, alreadyApproved: false });

    const b = await mk("ch-b");
    await prisma.saasReferralAttribution.update({
      where: { referredUserId: b.u },
      data: { status: "APPROVED" },
    });
    const r3 = await prisma.$transaction((tx) =>
      onChargeReversed(tx, { organizationId: b.referred, chargeId: "ch-b" }),
    );
    // Feature-038.2: aprovada e estornada → o benefício é desfeito.
    expect(r3).toEqual({ canceled: false, alreadyApproved: true });
    expect(await attribution(b.u)).toMatchObject({ status: "CANCELED" });
    expect((await attribution(b.u)).reversedAt).not.toBeNull();
  });

  it("estorno de outra cobrança não cancela a indicação", async () => {
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
    );
    await linkAttributionToOrganization(prisma, {
      userId: u,
      organizationId: referred,
    });
    await prisma.$transaction((tx) =>
      onChargePaid(tx, {
        organizationId: referred,
        chargeId: "ch-original",
        now: NOW,
      }),
    );
    await prisma.$transaction((tx) =>
      onChargeReversed(tx, {
        organizationId: referred,
        chargeId: "ch-renovacao",
      }),
    );
    expect((await attribution(u)).status).toBe("ELIGIBLE");
  });

  it("a rotina legada continua convertendo quem já estava elegível", async () => {
    vi.mocked(adminGrantAddon).mockClear();
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await provision(u, referred);
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u, ...ATTR(u) }),
    );
    await prisma.saasReferralAttribution.update({
      where: { referredUserId: u },
      data: { status: "ELIGIBLE", eligibleAt: NOW, chargeId: "ch-legado" },
    });
    const out = await processConversions(prisma, NOW, PAID(5000));
    expect(out.converted).toBeGreaterThanOrEqual(1);
    expect((await attribution(u)).status).toBe("APPROVED");
    expect(await getFlowReferral(prisma, referrer)).toMatchObject({
      converted: 1,
    });
  });
});
