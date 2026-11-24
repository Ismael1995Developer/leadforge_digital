/**
 * Política de trial (Feature-048.1) no banco real: idempotência, vigência
 * futura, teto da versão e histórico só de inserção.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import { getTrialPolicyView, setTrialPolicy } from "./trial-policy-admin";

const RUN = `tp${Date.now()}`;
const KEY = "erp_juridico" as const;
const createdProductIds: string[] = [];
const createdVersionIds: string[] = [];
let productId = "";

async function purgePolicies() {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasTrialPolicy.deleteMany({ where: { productId } });
    if (createdVersionIds.length) {
      await tx.saasOfferVersion.deleteMany({
        where: { id: { in: createdVersionIds } },
      });
    }
    for (const id of createdProductIds) {
      await tx.saasProduct.delete({ where: { id } });
    }
  });
}

beforeAll(async () => {
  let p = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (!p) {
    p = await prisma.saasProduct.create({
      data: { key: KEY, name: `${RUN}-erp` },
    });
    createdProductIds.push(p.id);
  }
  productId = p.id;
  // Versão publicada de 90 dias de trial, só para dar o teto desta suíte.
  const last = await prisma.saasOfferVersion.findFirst({
    where: { productId },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  const v = await prisma.saasOfferVersion.create({
    data: {
      productId,
      versionNumber: (last?.versionNumber ?? 0) + 1,
      limitsApproved: true,
      publishedAt: new Date("2099-01-01"),
      snapshot: { packages: {}, promotion: { durationDays: 90, modules: [] } },
    },
  });
  createdVersionIds.push(v.id);
  await prisma.saasTrialPolicy
    .deleteMany({ where: { productId } })
    .catch(() => undefined);
});

afterAll(async () => {
  await purgePolicies();
});

const base = {
  productKey: KEY,
  actorId: "u-master",
  reason: `${"x".repeat(12)}`,
};
const count = () => prisma.saasTrialPolicy.count({ where: { productId } });

describe("política de trial (048.1)", () => {
  it("sem linha: ligado com os dias da versão; ligar sem dias não grava nada", async () => {
    const before = await count();
    const r = await setTrialPolicy({ ...base, enabled: true });
    expect(r.changed).toBe(false);
    expect(await count()).toBe(before);
    const view = await getTrialPolicyView(prisma, KEY);
    expect(view).toMatchObject({ enabled: true, source: "default" });
  });

  it("desligar grava uma linha e repetir não grava outra", async () => {
    const r1 = await setTrialPolicy({ ...base, enabled: false });
    const r2 = await setTrialPolicy({ ...base, enabled: false });
    expect(r1.changed).toBe(true);
    expect(r2.changed).toBe(false);
    expect(r1.view).toMatchObject({ enabled: false, effectiveDays: 0 });
    expect(await count()).toBe(1);
  });

  it("religar com dias: vale o pedido, limitado à versão", async () => {
    const r = await setTrialPolicy({
      ...base,
      enabled: true,
      durationDays: 14,
    });
    expect(r.changed).toBe(true);
    expect(r.view).toMatchObject({
      enabled: true,
      durationDays: 14,
      source: "policy",
    });
    expect(r.view.versionDays).toBe(90);
    expect(r.view.effectiveDays).toBe(14);
    const again = await setTrialPolicy({
      ...base,
      enabled: true,
      durationDays: 14,
    });
    expect(again.changed).toBe(false);
  });

  it("recusa dias fora de 1 a 90, motivo curto e vigência no passado", async () => {
    for (const durationDays of [0, 91, 1.5]) {
      await expect(
        setTrialPolicy({ ...base, enabled: true, durationDays }),
      ).rejects.toThrow();
    }
    await expect(
      setTrialPolicy({
        ...base,
        enabled: true,
        durationDays: 10,
        reason: "curto",
      }),
    ).rejects.toThrow();
    await expect(
      setTrialPolicy({
        ...base,
        enabled: false,
        effectiveFrom: new Date("2020-01-01"),
      }),
    ).rejects.toThrow();
  });

  it("mudança agendada fica pendente e só vale na data", async () => {
    const future = new Date(Date.now() + 10 * 86_400_000);
    const r = await setTrialPolicy({
      ...base,
      enabled: false,
      effectiveFrom: future,
    });
    expect(r.changed).toBe(true);
    // Hoje continua valendo a anterior (14 dias).
    expect(r.view).toMatchObject({ enabled: true, durationDays: 14 });
    expect(r.view.pending).toMatchObject({ enabled: false });
    const later = await getTrialPolicyView(
      prisma,
      KEY,
      new Date(future.getTime() + 1000),
    );
    expect(later.enabled).toBe(false);
  });

  it("o histórico é só de inserção: editar ou apagar é recusado pelo banco", async () => {
    const row = await prisma.saasTrialPolicy.findFirstOrThrow({
      where: { productId },
    });
    await expect(
      prisma.saasTrialPolicy.update({
        where: { id: row.id },
        data: { enabled: !row.enabled },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.saasTrialPolicy.delete({ where: { id: row.id } }),
    ).rejects.toThrow();
  });

  it("a coluna de motivo da isenção existe e é nula nas concessões antigas", async () => {
    const r = await prisma.$queryRaw<
      Array<{ is_nullable: string }>
    >`SELECT is_nullable FROM information_schema.columns
       WHERE table_name = 'SaasPackageAssignment' AND column_name = 'reason'`;
    expect(r[0]?.is_nullable).toBe("YES");
  });
});
