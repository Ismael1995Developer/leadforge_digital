/**
 * Recompensas da indicação (Feature-038.2): carência, aprovação idempotente e
 * concorrente, crédito, comissão e reversão. Banco `_test`. O livro financeiro
 * não se monta em fixture: a cobrança entra por injeção (`chargeLookup`), e a
 * concessão de assentos é verificada por mock (ela tem teste próprio).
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
  applyCreditEntryInTx,
  CreditWalletError,
  getCreditBalance,
} from "@backend/lib/saas-credits/wallet";
import {
  attributeSignup,
  createAffiliate,
  getFlowReferral,
  getOrCreateOrganizationCode,
  linkAttributionToOrganization,
  processConversions,
} from "./repository";
import { upsertProgram, type GrowthProgramDTO } from "./growth";
import { onChargePaid, onChargeReversed } from "./hooks";
import {
  approveAttribution,
  listCommissions,
  markCommissionPaid,
} from "./rewards";

const RUN = `rw${Date.now()}`;
const NOW = new Date("2026-11-17T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const tenantIds: string[] = [];
const orgIds: string[] = [];
const userIds: string[] = [];
const PRODUCT = "erp_juridico";

const paid = (amountCents: number) => async () => ({
  status: "paid",
  amountCents,
});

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

const program = (over: Partial<GrowthProgramDTO> = {}) => ({
  active: true,
  rewardType: "CREDIT_FIXED" as const,
  rewardAmount: 5000,
  rewardMonths: null,
  validationDays: 7,
  maxRewardsPerReferrer: null,
  affiliateCommissionBps: null,
  ...over,
});

async function setProgram(
  productKey: string,
  over: Partial<GrowthProgramDTO> = {},
) {
  await upsertProgram(prisma, productKey, program(over));
}

/** Indicação elegível (pagamento já confirmado), pronta para aprovar. */
async function eligible(options: {
  referrerOrg: string;
  code: string;
  productKey?: string;
  chargeId?: string;
}) {
  const productKey = options.productKey ?? PRODUCT;
  const referred = await org();
  const u = await user();
  await prisma.$transaction((tx) =>
    attributeSignup(tx, {
      code: options.code,
      userId: u,
      email: `${u}@indicado.test`,
      productKey,
    }),
  );
  await linkAttributionToOrganization(prisma, {
    userId: u,
    organizationId: referred,
  });
  const chargeId = options.chargeId ?? `ch-${randomUUID().slice(0, 8)}`;
  await prisma.$transaction((tx) =>
    onChargePaid(tx, { organizationId: referred, chargeId, now: NOW }),
  );
  const attribution = await prisma.saasReferralAttribution.findUniqueOrThrow({
    where: { referredUserId: u },
  });
  return { referred, userId: u, attribution, chargeId };
}

const reload = (id: string) =>
  prisma.saasReferralAttribution.findUniqueOrThrow({ where: { id } });

afterAll(async () => {
  await prisma.saasGrowthProgram.deleteMany({
    where: { productKey: { in: ["erp_juridico", "leadforge_flow"] } },
  });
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

describe("carteira de crédito (038.2)", () => {
  const input = (organizationId: string, over = {}) => ({
    organizationId,
    productKey: PRODUCT,
    kind: "referral_reward" as const,
    amountCents: 1000,
    idempotencyKey: `k-${randomUUID()}`,
    ...over,
  });

  it("credita, repete a mesma chave sem duplicar e recusa a mesma chave com outro valor", async () => {
    const o = await org();
    const first = input(o);
    const a = await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, first),
    );
    const b = await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, first),
    );
    expect(a).toMatchObject({ created: true, balanceCents: 1000 });
    expect(b).toMatchObject({ created: false, balanceCents: 1000 });
    await expect(
      prisma.$transaction((tx) =>
        applyCreditEntryInTx(tx, { ...first, amountCents: 2000 }),
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await getCreditBalance(prisma, o, PRODUCT)).toBe(1000);
  });

  it("saldo nunca fica negativo, nem com dois débitos ao mesmo tempo", async () => {
    const o = await org();
    await prisma.$transaction((tx) => applyCreditEntryInTx(tx, input(o)));
    const debit = () =>
      prisma
        .$transaction((tx) =>
          applyCreditEntryInTx(
            tx,
            input(o, { kind: "charge_applied", amountCents: -700 }),
          ),
        )
        .then(
          () => "ok",
          (e) => (e instanceof CreditWalletError ? e.code : "outro"),
        );
    const results = await Promise.all([debit(), debit()]);
    expect(results.sort()).toEqual(["INSUFFICIENT_BALANCE", "ok"]);
    expect(await getCreditBalance(prisma, o, PRODUCT)).toBe(300);
  });

  it("o sinal precisa combinar com o tipo e o saldo é por produto", async () => {
    const o = await org();
    await expect(
      prisma.$transaction((tx) =>
        applyCreditEntryInTx(tx, input(o, { amountCents: -5 })),
      ),
    ).rejects.toMatchObject({ code: "INVALID_AMOUNT" });
    await prisma.$transaction((tx) => applyCreditEntryInTx(tx, input(o)));
    expect(await getCreditBalance(prisma, o, PRODUCT)).toBe(1000);
    expect(await getCreditBalance(prisma, o, "leadforge_flow")).toBe(0);
  });
});

describe("aprovação das indicações (038.2)", () => {
  it("só aprova depois da carência; crédito fixo entra uma vez, mesmo com rotinas simultâneas", async () => {
    await setProgram(PRODUCT, { validationDays: 7, rewardAmount: 5000 });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const { attribution, chargeId } = await eligible({
      referrerOrg: referrer,
      code,
    });
    expect(attribution.validationEndsAt?.toISOString()).toBe(
      new Date(NOW.getTime() + 7 * DAY).toISOString(),
    );
    const deps = { chargeLookup: paid(9900) };

    // Antes do fim da carência: nada acontece.
    const early = await processConversions(
      prisma,
      new Date(NOW.getTime() + 3 * DAY),
      deps,
    );
    expect(early.approved).toBe(0);
    expect((await reload(attribution.id)).status).toBe("ELIGIBLE");
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(0);

    // Depois: duas rotinas ao mesmo tempo emitem UMA vez.
    const later = new Date(NOW.getTime() + 8 * DAY);
    const runs = await Promise.all([
      processConversions(prisma, later, deps),
      processConversions(prisma, later, deps),
    ]);
    expect(runs.reduce((n, r) => n + r.approved, 0)).toBeGreaterThanOrEqual(1);
    const row = await reload(attribution.id);
    expect(row.status).toBe("APPROVED");
    expect(row.approvedAt).not.toBeNull();
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(5000);
    expect(
      await prisma.saasCreditLedgerEntry.count({
        where: { refType: "referral", refId: attribution.id },
      }),
    ).toBe(1);
    // Repetir depois de aprovada não emite de novo.
    await processConversions(prisma, later, deps);
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(5000);
    expect(await getFlowReferral(prisma, referrer)).toMatchObject({
      converted: 1,
      creditBalanceCents: 5000,
    });
    expect(chargeId).toBeTruthy();
  });

  it("crédito em % usa o valor pago pela indicada", async () => {
    await setProgram(PRODUCT, {
      validationDays: 0,
      rewardType: "CREDIT_PERCENT",
      rewardAmount: 1000, // 10%
    });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const { attribution } = await eligible({ referrerOrg: referrer, code });
    await approveAttribution(prisma, attribution.id, NOW, paid(9900));
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(990);
  });

  it("cobrança que deixou de estar paga cancela em vez de aprovar", async () => {
    await setProgram(PRODUCT, { validationDays: 0 });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const { attribution } = await eligible({ referrerOrg: referrer, code });
    const outcome = await approveAttribution(
      prisma,
      attribution.id,
      NOW,
      async () => ({ status: "refunded", amountCents: 9900 }),
    );
    expect(outcome).toBe("canceled");
    expect((await reload(attribution.id)).status).toBe("CANCELED");
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(0);
  });

  it("o teto por quem indica recusa a indicação seguinte", async () => {
    await setProgram(PRODUCT, { validationDays: 0, maxRewardsPerReferrer: 1 });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const a = await eligible({ referrerOrg: referrer, code });
    const b = await eligible({ referrerOrg: referrer, code });
    expect(
      await approveAttribution(prisma, a.attribution.id, NOW, paid(9900)),
    ).toBe("approved");
    expect(
      await approveAttribution(prisma, b.attribution.id, NOW, paid(9900)),
    ).toBe("rejected");
    expect(await reload(b.attribution.id)).toMatchObject({
      status: "REJECTED",
      rejectReason: "REFERRER_LIMIT",
    });
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(5000);
  });

  it("assentos (Flow): concede uma vez pela chave referral:<id>, com a duração do programa", async () => {
    vi.mocked(adminGrantAddon).mockClear();
    await setProgram("leadforge_flow", {
      rewardType: "SEATS",
      rewardAmount: 3,
      rewardMonths: 6,
      validationDays: 0,
    });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const { attribution } = await eligible({
      referrerOrg: referrer,
      code,
      productKey: "leadforge_flow",
    });
    await approveAttribution(prisma, attribution.id, NOW, paid(3000));
    await approveAttribution(prisma, attribution.id, NOW, paid(3000));
    expect(adminGrantAddon).toHaveBeenCalledTimes(1);
    expect(adminGrantAddon).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: referrer,
        amount: 3,
        idempotencyKey: `referral:${attribution.id}`,
        periodEndsAt: new Date("2027-05-17T12:00:00Z"),
      }),
    );
    expect((await reload(attribution.id)).rewardGrantId).toBe("grant-1");
  });

  it("o programa recusa assentos para o LegisPro", async () => {
    await expect(
      setProgram(PRODUCT, {
        rewardType: "SEATS",
        rewardAmount: 2,
        rewardMonths: 12,
      }),
    ).rejects.toThrow(/assentos/);
  });
});

describe("comissão de afiliado (038.2)", () => {
  it("nasce disponível na aprovação, uma por indicação; o pagamento é manual e idempotente", async () => {
    await setProgram(PRODUCT, { validationDays: 0 });
    const aff = await createAffiliate(prisma, {
      name: `Afiliado ${RUN}`,
      email: `${randomUUID()}@${RUN}.test`,
      commissionBps: 1000,
    });
    const a = await eligible({ referrerOrg: "", code: aff.code });
    await approveAttribution(prisma, a.attribution.id, NOW, paid(9900));
    await approveAttribution(prisma, a.attribution.id, NOW, paid(9900));
    const list = (await listCommissions(prisma)).filter(
      (c) => c.code === aff.code,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ amountCents: 990, status: "AVAILABLE" });

    await markCommissionPaid(prisma, list[0].id, "admin-1", "PIX 17/11");
    await markCommissionPaid(prisma, list[0].id, "admin-2", "outra nota");
    const paidRow = await prisma.saasAffiliateCommission.findUniqueOrThrow({
      where: { id: list[0].id },
    });
    expect(paidRow).toMatchObject({
      status: "PAID",
      paidById: "admin-1",
      paymentNote: "PIX 17/11",
    });
  });

  it("estorno depois de paga marca REVERSED e pede recuperação manual", async () => {
    await setProgram(PRODUCT, { validationDays: 0 });
    const aff = await createAffiliate(prisma, {
      name: `Afiliado2 ${RUN}`,
      email: `${randomUUID()}@${RUN}.test`,
      commissionBps: 2000,
    });
    const a = await eligible({ referrerOrg: "", code: aff.code });
    await approveAttribution(prisma, a.attribution.id, NOW, paid(5000));
    const [commission] = (await listCommissions(prisma)).filter(
      (c) => c.code === aff.code,
    );
    await markCommissionPaid(prisma, commission.id, "admin-1", null);
    await prisma.$transaction((tx) =>
      onChargeReversed(tx, {
        organizationId: a.referred,
        chargeId: a.chargeId,
        now: NOW,
      }),
    );
    const after = (await listCommissions(prisma)).find(
      (c) => c.id === commission.id,
    )!;
    expect(after).toMatchObject({ status: "REVERSED", needsRecovery: true });
    expect((await reload(a.attribution.id)).status).toBe("CANCELED");
    // Estornada não reabre para pagamento.
    await expect(
      markCommissionPaid(prisma, commission.id, "admin-1", null),
    ).rejects.toThrow(/não pode/);
  });
});

describe("reversão do crédito no estorno (038.2)", () => {
  it("estorna todo o crédito quando ainda há saldo, e só uma vez", async () => {
    await setProgram(PRODUCT, { validationDays: 0, rewardAmount: 5000 });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const a = await eligible({ referrerOrg: referrer, code });
    await approveAttribution(prisma, a.attribution.id, NOW, paid(9900));
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(5000);

    const reverse = () =>
      prisma.$transaction((tx) =>
        onChargeReversed(tx, {
          organizationId: a.referred,
          chargeId: a.chargeId,
          now: NOW,
        }),
      );
    await Promise.all([reverse(), reverse()]);
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(0);
    expect(
      await prisma.saasCreditLedgerEntry.count({
        where: { refId: a.attribution.id, kind: "referral_reversal" },
      }),
    ).toBe(1);
    expect(await reload(a.attribution.id)).toMatchObject({
      status: "CANCELED",
    });
    expect((await reload(a.attribution.id)).reversedAt).not.toBeNull();
  });

  it("o que já foi gasto não volta: estorna só até o saldo e registra a diferença", async () => {
    await setProgram(PRODUCT, { validationDays: 0, rewardAmount: 5000 });
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const a = await eligible({ referrerOrg: referrer, code });
    await approveAttribution(prisma, a.attribution.id, NOW, paid(9900));
    // 3.000 já foram usados numa cobrança.
    await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, {
        organizationId: referrer,
        productKey: PRODUCT,
        kind: "charge_applied",
        amountCents: -3000,
        idempotencyKey: `uso-${randomUUID()}`,
      }),
    );
    await prisma.$transaction((tx) =>
      onChargeReversed(tx, {
        organizationId: a.referred,
        chargeId: a.chargeId,
        now: NOW,
      }),
    );
    expect(await getCreditBalance(prisma, referrer, PRODUCT)).toBe(0);
    const reversal = await prisma.saasCreditLedgerEntry.findFirstOrThrow({
      where: { refId: a.attribution.id, kind: "referral_reversal" },
    });
    expect(reversal.amountCents).toBe(-2000);
    expect(reversal.reason).toContain("3000");
  });
});

describe("comissão por mensalidade no banco (047.2)", () => {
  it("o mesmo vínculo aceita uma comissão por cobrança; a mesma cobrança não duplica", async () => {
    await setProgram(PRODUCT, { validationDays: 0 });
    const aff = await createAffiliate(prisma, {
      name: `Afiliado3 ${RUN}`,
      email: `${randomUUID()}@${RUN}.test`,
      commissionBps: 1000,
      commissionMonths: 3,
    });
    const a = await eligible({ referrerOrg: "", code: aff.code });
    await approveAttribution(prisma, a.attribution.id, NOW, paid(10_000));
    const first = await prisma.saasAffiliateCommission.findFirstOrThrow({
      where: { attributionId: a.attribution.id },
    });
    // a 1ª comissão já sai com a cobrança e a mensalidade
    expect(first).toMatchObject({
      chargeId: a.chargeId,
      amountCents: 1000,
      monthsCovered: 1,
      installmentFrom: 1,
    });

    const segunda = {
      attributionId: a.attribution.id,
      codeId: first.codeId,
      chargeId: `ch-2-${RUN}`,
      amountCents: 1000,
      installmentFrom: 2,
      status: "ACCRUED" as const,
      availableAt: NOW,
    };
    // antes da 047.2 a chave única por vínculo recusaria esta
    await prisma.saasAffiliateCommission.create({ data: segunda });
    // replay do mesmo pagamento: ignorado pela chave (vínculo, cobrança)
    const replay = await prisma.saasAffiliateCommission.createMany({
      data: [segunda],
      skipDuplicates: true,
    });
    expect(replay.count).toBe(0);
    await expect(
      prisma.saasAffiliateCommission.create({ data: segunda }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await prisma.saasAffiliateCommission.count({
        where: { attributionId: a.attribution.id },
      }),
    ).toBe(2);
  });
});
