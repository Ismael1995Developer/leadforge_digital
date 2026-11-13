/**
 * Carteira de IA (Feature-027.2) contra o Postgres de teste.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-ai/wallet.integration.test.ts --maxWorkers=1
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { insertOrganization } from "../saas-catalog/repository";
import { applyAiLedgerEntry, getAiWallet } from "./wallet";

const RUN = `f027-${Date.now()}`;
const orgIds: string[] = [];
let seq = 0;
const key = (label: string) => `${RUN}-${label}-${(seq += 1)}`;

async function org(suffix: string) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  orgIds.push(row.id);
  return row.id;
}

beforeAll(() => {
  requireTestDatabaseUrl();
});

afterAll(async () => {
  await prisma.saasAiLedgerEntry.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasAiWallet.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

describe("carteira de IA", () => {
  it("credita, debita e mostra o saldo e o histórico", async () => {
    const id = await org("basico");
    await applyAiLedgerEntry({
      organizationId: id,
      kind: "credit_purchase",
      amountCents: 5000,
      idempotencyKey: key("recarga"),
    });
    const debit = await applyAiLedgerEntry({
      organizationId: id,
      kind: "debit_usage",
      amountCents: -1200,
      idempotencyKey: key("uso"),
    });
    expect(debit).toMatchObject({ created: true, balanceCents: 3800 });
    const wallet = await getAiWallet(id);
    expect(wallet.balanceCents).toBe(3800);
    expect(wallet.entries.map((e) => e.amountCents)).toEqual([-1200, 5000]);
  });

  it("recusa débito maior que o saldo e não grava nada", async () => {
    const id = await org("insuficiente");
    await applyAiLedgerEntry({
      organizationId: id,
      kind: "credit_purchase",
      amountCents: 100,
      idempotencyKey: key("recarga"),
    });
    await expect(
      applyAiLedgerEntry({
        organizationId: id,
        kind: "debit_usage",
        amountCents: -101,
        idempotencyKey: key("uso"),
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE", status: 402 });
    expect((await getAiWallet(id)).balanceCents).toBe(100);
    expect(
      await prisma.saasAiLedgerEntry.count({ where: { organizationId: id } }),
    ).toBe(1);
  });

  it("a mesma chave não lança duas vezes; com outro valor é conflito", async () => {
    const id = await org("idem");
    const k = key("recarga");
    const first = await applyAiLedgerEntry({
      organizationId: id,
      kind: "credit_purchase",
      amountCents: 700,
      idempotencyKey: k,
    });
    const again = await applyAiLedgerEntry({
      organizationId: id,
      kind: "credit_purchase",
      amountCents: 700,
      idempotencyKey: k,
    });
    expect(again).toEqual({ ...first, created: false });
    await expect(
      applyAiLedgerEntry({
        organizationId: id,
        kind: "credit_purchase",
        amountCents: 900,
        idempotencyKey: k,
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect((await getAiWallet(id)).balanceCents).toBe(700);
  });

  it("débitos simultâneos nunca deixam o saldo negativo", async () => {
    const id = await org("corrida");
    await applyAiLedgerEntry({
      organizationId: id,
      kind: "credit_purchase",
      amountCents: 1000,
      idempotencyKey: key("recarga"),
    });
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        applyAiLedgerEntry({
          organizationId: id,
          kind: "debit_usage",
          amountCents: -600,
          idempotencyKey: key("uso"),
        }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    expect(ok).toBe(1);
    expect((await getAiWallet(id)).balanceCents).toBe(400);
  });

  it("recusa valor zero, sinal trocado e organização inexistente", async () => {
    const id = await org("invalido");
    await expect(
      applyAiLedgerEntry({
        organizationId: id,
        kind: "debit_usage",
        amountCents: 10,
        idempotencyKey: key("x"),
      }),
    ).rejects.toMatchObject({ code: "INVALID_AMOUNT" });
    await expect(
      applyAiLedgerEntry({
        organizationId: id,
        kind: "adjustment",
        amountCents: 0,
        idempotencyKey: key("x"),
      }),
    ).rejects.toMatchObject({ code: "INVALID_AMOUNT" });
    await expect(
      applyAiLedgerEntry({
        organizationId: "org-que-nao-existe-000",
        kind: "adjustment",
        amountCents: 10,
        idempotencyKey: key("x"),
      }),
    ).rejects.toMatchObject({ code: "ORGANIZATION_NOT_FOUND" });
  });
});
