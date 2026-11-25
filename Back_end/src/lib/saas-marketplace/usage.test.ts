import { describe, expect, it } from "vitest";
import {
  commitUsage,
  decideUsage,
  UsageConflictError,
  type UsageBucket,
  type UsageDb,
} from "./usage";

const bucket = (patch: Partial<UsageBucket> = {}): UsageBucket => ({
  metric: "calculations",
  included: 2,
  unlimited: false,
  used: 0,
  reserved: 0,
  ...patch,
});

describe("decisão de consumo", () => {
  it("reserva dentro da cota e recusa o que passa", () => {
    const first = decideUsage(bucket(), {
      action: "reserve",
      amount: 1,
      idempotencyKey: "reserva-um",
    });
    expect(first).toMatchObject({
      status: "applied",
      bucket: { reserved: 1, used: 0 },
    });
    if (first.status !== "applied") return;
    const second = decideUsage(first.bucket, {
      action: "reserve",
      amount: 2,
      idempotencyKey: "reserva-dois",
    });
    expect(second).toMatchObject({ status: "rejected", code: "exceeded" });
  });

  it("trata zero como não incluído e ilimitado como flag", () => {
    expect(
      decideUsage(bucket({ included: 0 }), {
        action: "reserve",
        amount: 1,
        idempotencyKey: "zero-nao-ilimitado",
      }),
    ).toMatchObject({ status: "rejected", code: "not_included" });
    expect(
      decideUsage(bucket({ included: 0, unlimited: true }), {
        action: "reserve",
        amount: 5,
        idempotencyKey: "flag-ilimitada",
      }),
    ).toMatchObject({ status: "applied", bucket: { reserved: 5 } });
  });

  it("confirma, libera e renova sem cobrar", () => {
    const reserved = bucket({ reserved: 1 });
    const confirmed = decideUsage(reserved, {
      action: "confirm",
      amount: 1,
      idempotencyKey: "confirma-um",
    });
    expect(confirmed).toMatchObject({
      status: "applied",
      bucket: { reserved: 0, used: 1 },
    });
    expect(
      decideUsage(bucket(), {
        action: "release",
        amount: 1,
        idempotencyKey: "libera-sem-reserva",
      }),
    ).toMatchObject({ code: "unknown_reservation" });
    expect(
      decideUsage(bucket({ used: 4, reserved: 2 }), {
        action: "renew",
        amount: 0,
        idempotencyKey: "novo-ciclo",
      }),
    ).toMatchObject({ status: "applied", bucket: { used: 0, reserved: 0 } });
  });
});

describe("gravação idempotente", () => {
  it("repete a mesma chave sem somar de novo e falha se o saldo mudou", async () => {
    const db = memory();
    const input = {
      organizationId: "org-1",
      productKey: "erp_juridico",
      moduleKey: "legal.calculator",
      metric: "calculations",
      cycleKey: "2026-11",
      included: 1,
      unlimited: false,
    };
    const first = await commitUsage(db, {
      ...input,
      command: { action: "reserve", amount: 1, idempotencyKey: "chave-unica" },
    });
    const again = await commitUsage(db, {
      ...input,
      command: { action: "reserve", amount: 1, idempotencyKey: "chave-unica" },
    });
    expect(first.status).toBe("applied");
    expect(again).toMatchObject({
      status: "duplicate",
      bucket: { reserved: 1 },
    });
    const blocked = await commitUsage(db, {
      ...input,
      command: { action: "reserve", amount: 1, idempotencyKey: "outra-chave" },
    });
    expect(blocked).toMatchObject({ status: "rejected", code: "exceeded" });

    db.saasMarketplaceUsageBalance.updateMany = async () => ({ count: 0 });
    await expect(
      commitUsage(db, {
        ...input,
        included: 20,
        command: {
          action: "reserve",
          amount: 1,
          idempotencyKey: "corrida-cota",
        },
      }),
    ).rejects.toBeInstanceOf(UsageConflictError);
    expect(
      db.events.some((event) => event.idempotencyKey === "corrida-cota"),
    ).toBe(false);
  });
});

function memory(): UsageDb & {
  balances: Array<{
    id: string;
    organizationId: string;
    productKey: string;
    moduleKey: string;
    metric: string;
    cycleKey: string;
    included: number;
    unlimited: boolean;
    used: number;
    reserved: number;
  }>;
  events: Array<{
    idempotencyKey: string;
    status: "applied" | "rejected";
    code: string | null;
  }>;
} {
  const balances: Array<{
    id: string;
    organizationId: string;
    productKey: string;
    moduleKey: string;
    metric: string;
    cycleKey: string;
    included: number;
    unlimited: boolean;
    used: number;
    reserved: number;
  }> = [];
  const events: Array<{
    idempotencyKey: string;
    status: "applied" | "rejected";
    code: string | null;
  }> = [];
  const db: UsageDb = {
    saasMarketplaceUsageBalance: {
      async findUnique({ where }) {
        const key = where.organizationId_productKey_moduleKey_metric_cycleKey;
        return (
          balances.find(
            (row) =>
              row.organizationId === key.organizationId &&
              row.productKey === key.productKey &&
              row.moduleKey === key.moduleKey &&
              row.metric === key.metric &&
              row.cycleKey === key.cycleKey,
          ) ?? null
        );
      },
      async create({ data }) {
        const row = { ...data, id: `b${balances.length + 1}` };
        balances.push(row);
        return row;
      },
      async updateMany({ where, data }) {
        const row = balances.find((item) => item.id === where.id);
        if (
          !row ||
          row.used !== where.used ||
          row.reserved !== where.reserved
        ) {
          return { count: 0 };
        }
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    saasMarketplaceUsageEvent: {
      async findUnique({ where }) {
        return (
          events.find(
            (event) => event.idempotencyKey === where.idempotencyKey,
          ) ?? null
        );
      },
      async create({ data }) {
        events.push({
          idempotencyKey: data.idempotencyKey,
          status: data.status,
          code: data.code,
        });
        return { status: data.status, code: data.code };
      },
    },
    async $transaction(run) {
      return run(db);
    },
  };
  return Object.assign(db, { balances, events });
}
