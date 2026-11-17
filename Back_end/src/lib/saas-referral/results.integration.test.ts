/**
 * Resultados do Crescimento (Feature-038.5): funil, custo, códigos e janela.
 * Banco `_test`. Como o banco é compartilhado, as conferências olham os
 * códigos criados aqui (e totais com `>=`), nunca um total absoluto.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { applyCreditEntryInTx } from "@backend/lib/saas-credits/wallet";
import { getOrCreateOrganizationCode } from "./repository";
import { growthResults, parseWindowDays } from "./results";

const RUN = `gr${Date.now()}`;
const NOW = new Date("2026-11-17T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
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
    data: { name: `Org ${RUN}`, tenantId },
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

describe("janela", () => {
  it("só aceita inteiros de 1 a 365; o resto cai em 30", () => {
    expect(parseWindowDays("7")).toBe(7);
    expect(parseWindowDays("1000")).toBe(365);
    expect(parseWindowDays("0")).toBe(30);
    expect(parseWindowDays("abc")).toBe(30);
    expect(parseWindowDays("2.5")).toBe(30);
    expect(parseWindowDays(undefined)).toBe(30);
  });
});

describe("growthResults (038.5)", () => {
  it("conta o funil por estado e por produto, ignora recusadas no funil e fora da janela", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const row = await prisma.saasReferralCode.findUniqueOrThrow({
      where: { code },
    });
    const mk = async (
      status: "PENDING" | "ELIGIBLE" | "APPROVED" | "CANCELED" | "REJECTED",
      extra: {
        productKey?: string;
        createdAt?: Date;
        rejectReason?: string;
      } = {},
    ) =>
      prisma.saasReferralAttribution.create({
        data: {
          codeId: row.id,
          referredUserId: await user(),
          status,
          productKey: extra.productKey ?? "erp_juridico",
          eligibleAt:
            status === "ELIGIBLE" || status === "APPROVED" ? NOW : null,
          rejectReason: extra.rejectReason ?? null,
          createdAt: extra.createdAt ?? new Date(NOW.getTime() - 2 * DAY),
        },
      });
    await mk("PENDING");
    await mk("ELIGIBLE");
    await mk("APPROVED");
    await mk("APPROVED", { productKey: "leadforge_flow" });
    await mk("CANCELED");
    await mk("REJECTED", { rejectReason: "SELF_REFERRAL" });
    await mk("APPROVED", { createdAt: new Date(NOW.getTime() - 40 * DAY) }); // fora da janela

    const out = await growthResults(prisma, 30, NOW);
    const top = out.topCodes.find((c) => c.code === code)!;
    expect(top).toMatchObject({ kind: "REFERRAL", signups: 5, approved: 2 });
    const legis = out.funnel.find((f) => f.productKey === "erp_juridico")!;
    const flow = out.funnel.find((f) => f.productKey === "leadforge_flow")!;
    // totais >= o criado aqui (o banco é compartilhado)
    expect(legis.signups).toBeGreaterThanOrEqual(4);
    expect(legis.paid).toBeGreaterThanOrEqual(2);
    expect(legis.approved).toBeGreaterThanOrEqual(1);
    expect(legis.canceled).toBeGreaterThanOrEqual(1);
    expect(legis.rejected).toBeGreaterThanOrEqual(1);
    expect(legis.rejectedByReason.SELF_REFERRAL).toBeGreaterThanOrEqual(1);
    expect(flow.approved).toBeGreaterThanOrEqual(1);
    // a janela maior enxerga a antiga
    const wide = await growthResults(prisma, 90, NOW);
    expect(wide.topCodes.find((c) => c.code === code)).toMatchObject({
      signups: 6,
      approved: 3,
    });
  });

  it("acessos por código na janela, custo do crédito e comissões; nada pessoal na resposta", async () => {
    const referrer = await org();
    const code = await getOrCreateOrganizationCode(prisma, referrer);
    const row = await prisma.saasReferralCode.findUniqueOrThrow({
      where: { code },
    });
    const day = (offset: number) =>
      new Date(
        Date.UTC(
          NOW.getUTCFullYear(),
          NOW.getUTCMonth(),
          NOW.getUTCDate() - offset,
        ),
      );
    await prisma.saasReferralClick.createMany({
      data: [
        { codeId: row.id, day: day(1), count: 4 },
        { codeId: row.id, day: day(2), count: 3 },
        { codeId: row.id, day: day(60), count: 99 }, // fora da janela de 30
      ],
    });
    const u = await user();
    const attribution = await prisma.saasReferralAttribution.create({
      data: {
        codeId: row.id,
        referredUserId: u,
        status: "APPROVED",
        productKey: "erp_juridico",
        eligibleAt: NOW,
        createdAt: new Date(NOW.getTime() - DAY),
      },
    });
    await prisma.$transaction(async (tx) => {
      await applyCreditEntryInTx(tx, {
        organizationId: referrer,
        productKey: "erp_juridico",
        kind: "referral_reward",
        amountCents: 5000,
        idempotencyKey: `res-${randomUUID()}`,
      });
      await applyCreditEntryInTx(tx, {
        organizationId: referrer,
        productKey: "erp_juridico",
        kind: "referral_reversal",
        amountCents: -2000,
        idempotencyKey: `res-${randomUUID()}`,
      });
    });
    await prisma.saasAffiliateCommission.create({
      data: {
        attributionId: attribution.id,
        codeId: row.id,
        amountCents: 700,
        status: "PAID",
        availableAt: NOW,
        createdAt: new Date(NOW.getTime() - DAY),
      },
    });

    const out = await growthResults(prisma, 30, NOW);
    expect(out.topCodes.find((c) => c.code === code)?.clicks).toBe(7);
    expect(out.clicks).toBeGreaterThanOrEqual(7);
    expect(out.clicks).toBeLessThan(7 + 99 + 1000); // os 99 de 60 dias atrás ficam de fora
    expect(out.rewards.creditIssuedCents).toBeGreaterThanOrEqual(5000);
    expect(out.rewards.creditReversedCents).toBeGreaterThanOrEqual(2000);
    expect(out.rewards.creditOutstandingCents).toBeGreaterThanOrEqual(3000);
    expect(out.rewards.commissionsPaidCents).toBeGreaterThanOrEqual(700);
    const text = JSON.stringify(out);
    expect(text).not.toContain("@");
    expect(text).not.toContain(u);
  });
});
