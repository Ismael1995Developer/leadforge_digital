import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./growth", () => ({
  getProgram: vi.fn(async () => ({
    validationDays: 7,
    affiliateCommissionBps: null,
  })),
}));

import type { Prisma } from "@prisma/client";
import {
  accrueInstallmentCommission,
  reverseInstallmentCommission,
} from "./installments";

type Charge = {
  id: string;
  subscriptionId: string;
  status: string;
  amountCents: number;
  billingCycle: "monthly" | "yearly";
  periodStart: Date;
};
type Commission = {
  attributionId: string;
  chargeId: string;
  amountCents: number;
  monthsCovered: number;
  installmentFrom: number;
  status: string;
};

const mes = (n: number) => new Date(Date.UTC(2027, n, 1));

/** Prisma falso, só com o que `installments.ts` lê e grava. */
function fakeTx(opts: {
  campaign: {
    commissionType: "PERCENT" | "FIXED";
    commissionBps: number | null;
    commissionFixedCents: number | null;
    commissionMonths: number | null;
  };
  charges: Charge[];
  firstChargeId: string;
}) {
  const commissions: Commission[] = [];
  const attribution = {
    id: "att-1",
    codeId: "code-1",
    productKey: "erp_juridico",
    chargeId: opts.firstChargeId,
    code: { kind: "AFFILIATE", ...opts.campaign },
  };
  const tx = {
    saasReferralAttribution: { findFirst: async () => attribution },
    saasCharge: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        opts.charges.find((c) => c.id === where.id) ?? null,
      findMany: async ({
        where,
      }: {
        where: {
          subscriptionId: string;
          status: string;
          periodStart: { gte: Date; lt: Date };
        };
      }) =>
        opts.charges.filter(
          (c) =>
            c.subscriptionId === where.subscriptionId &&
            c.status === where.status &&
            c.periodStart >= where.periodStart.gte &&
            c.periodStart < where.periodStart.lt,
        ),
    },
    saasAffiliateCommission: {
      createMany: async ({ data }: { data: Commission[] }) => {
        for (const row of data) {
          // chave única (vínculo, cobrança), como no banco
          if (
            !commissions.some(
              (c) =>
                c.attributionId === row.attributionId &&
                c.chargeId === row.chargeId,
            )
          )
            commissions.push({ ...row });
        }
        return { count: data.length };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { chargeId: string };
        data: { status: string };
      }) => {
        let count = 0;
        for (const c of commissions)
          if (c.chargeId === where.chargeId && c.status !== "REVERSED") {
            c.status = data.status;
            count += 1;
          }
        return { count };
      },
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, commissions };
}

const mensal = (i: number, valor = 10_000): Charge => ({
  id: `c${i}`,
  subscriptionId: "sub-1",
  status: "paid",
  amountCents: valor,
  billingCycle: "monthly",
  periodStart: mes(i),
});

const pct3 = {
  commissionType: "PERCENT" as const,
  commissionBps: 1000,
  commissionFixedCents: null,
  commissionMonths: 3,
};

beforeEach(() => vi.clearAllMocks());

describe("accrueInstallmentCommission (Feature-047.2)", () => {
  const now = new Date("2027-05-01T12:00:00Z");

  it("10% por 3 mensalidades: a 2ª e a 3ª geram comissão; a 4ª não", async () => {
    const charges = [mensal(0), mensal(1), mensal(2), mensal(3)];
    const { tx, commissions } = fakeTx({
      campaign: pct3,
      charges,
      firstChargeId: "c0",
    });
    const run = (id: string) =>
      accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: id,
        now,
      });
    // a 1ª é da aprovação (rewards.ts), não daqui
    expect(await run("c0")).toBe("first_charge");
    expect(await run("c1")).toBe("created");
    expect(await run("c2")).toBe("created");
    expect(await run("c3")).toBe("campaign_done");
    expect(
      commissions.map((c) => [c.chargeId, c.amountCents, c.installmentFrom]),
    ).toEqual([
      ["c1", 1000, 2],
      ["c2", 1000, 3],
    ]);
    expect(commissions.every((c) => c.status === "ACCRUED")).toBe(true);
  });

  it("replay do mesmo pagamento não duplica", async () => {
    const { tx, commissions } = fakeTx({
      campaign: pct3,
      charges: [mensal(0), mensal(1)],
      firstChargeId: "c0",
    });
    for (let i = 0; i < 3; i++)
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: "c1",
        now,
      });
    expect(commissions).toHaveLength(1);
  });

  it("enquanto for cliente: a 24ª mensalidade ainda comissiona", async () => {
    const charges = Array.from({ length: 24 }, (_, i) => mensal(i));
    const { tx, commissions } = fakeTx({
      campaign: { ...pct3, commissionMonths: null },
      charges,
      firstChargeId: "c0",
    });
    expect(
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: "c23",
        now,
      }),
    ).toBe("created");
    expect(commissions[0].installmentFrom).toBe(24);
  });

  it("depois de um anual, a contagem pula 12 mensalidades", async () => {
    const anual: Charge = {
      id: "a0",
      subscriptionId: "sub-1",
      status: "paid",
      amountCents: 120_000,
      billingCycle: "yearly",
      periodStart: mes(0),
    };
    const renovacao: Charge = { ...anual, id: "a1", periodStart: mes(12) };
    const { tx, commissions } = fakeTx({
      campaign: { ...pct3, commissionMonths: 18 },
      charges: [anual, renovacao],
      firstChargeId: "a0",
    });
    expect(
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: "a1",
        now,
      }),
    ).toBe("created");
    // faltavam 6 das 18: 10% × R$ 100 × 6
    expect(commissions[0]).toMatchObject({
      amountCents: 6000,
      monthsCovered: 6,
      installmentFrom: 13,
    });
  });

  it("cobrança de outra assinatura ou ainda não paga não gera", async () => {
    const outra = { ...mensal(1), id: "x1", subscriptionId: "sub-2" };
    const aberta = { ...mensal(2), id: "x2", status: "open" };
    const { tx, commissions } = fakeTx({
      campaign: pct3,
      charges: [mensal(0), outra, aberta],
      firstChargeId: "c0",
    });
    expect(
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: "x1",
        now,
      }),
    ).toBe("no_affiliate");
    expect(
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: "x2",
        now,
      }),
    ).toBe("not_paid");
    expect(commissions).toHaveLength(0);
  });

  it("estorno desfaz só a comissão daquela cobrança", async () => {
    const { tx, commissions } = fakeTx({
      campaign: pct3,
      charges: [mensal(0), mensal(1), mensal(2)],
      firstChargeId: "c0",
    });
    for (const id of ["c1", "c2"])
      await accrueInstallmentCommission(tx, {
        organizationId: "org",
        chargeId: id,
        now,
      });
    expect(
      await reverseInstallmentCommission(tx, { chargeId: "c1", now }),
    ).toBe(1);
    expect(commissions.map((c) => [c.chargeId, c.status])).toEqual([
      ["c1", "REVERSED"],
      ["c2", "ACCRUED"],
    ]);
  });
});
