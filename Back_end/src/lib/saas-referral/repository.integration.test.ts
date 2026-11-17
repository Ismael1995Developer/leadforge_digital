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
  processConversions,
} from "./repository";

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
      attributeSignup(tx, { code: "ZZZZZZZZ", userId: u1 }),
    );
    const count = (id: string) =>
      prisma.saasReferralAttribution.count({ where: { referredUserId: id } });
    expect(await count(u1)).toBe(0);
    await prisma.$transaction((tx) =>
      attributeSignup(tx, { code, userId: u1 }),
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
      attributeSignup(tx, { code, userId: u2 }),
    );
    expect(await count(u2)).toBe(0);
  });

  it("só converte depois do primeiro pagamento; recompensa e conversão acontecem uma vez", async () => {
    vi.mocked(adminGrantAddon).mockClear();
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await provision(u, referred);
    await prisma.$transaction((tx) => attributeSignup(tx, { code, userId: u }));

    const now = new Date("2026-11-11T12:00:00Z");
    const semPagar = await processConversions(prisma, now, async () => null);
    expect(semPagar.converted).toBe(0);
    expect(adminGrantAddon).not.toHaveBeenCalled();

    const pagou = async () => 9900;
    await Promise.all([
      processConversions(prisma, now, pagou),
      processConversions(prisma, now, pagou),
    ]);
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("CONVERTED");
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
      attributeSignup(tx, { code: aff.code, userId: u }),
    );
    await processConversions(prisma, new Date(), async () => 9900);
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("CONVERTED");
    expect(row.commissionCents).toBe(990);
    expect(row.rewardGrantId).toBeNull();
  });

  it("Bug-034: cadastro do LegisPro também converte (a provisão usa o produto do rascunho)", async () => {
    const referrer = await org();
    const referred = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const u = await user();
    await provision(u, referred, "erp_juridico");
    await prisma.$transaction((tx) => attributeSignup(tx, { code, userId: u }));

    const out = await processConversions(prisma, new Date(), async () => 5990);
    expect(out.converted).toBeGreaterThanOrEqual(1);
    const row = await prisma.saasReferralAttribution.findUniqueOrThrow({
      where: { referredUserId: u },
    });
    expect(row.status).toBe("CONVERTED");
  });
});
