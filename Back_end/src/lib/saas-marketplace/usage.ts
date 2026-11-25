/**
 * Motor de consumo do módulo. Puro na decisão; a gravação só confirma
 * a linha que ainda está no valor lido. Não emite cobrança.
 *
 * Cota 0 não é ilimitada. Ilimitado exige a flag. A mesma chave de
 * idempotência devolve a decisão anterior e não mexe no saldo.
 */

export interface UsageBucket {
  metric: string;
  included: number;
  unlimited: boolean;
  used: number;
  reserved: number;
}

export type UsageAction = "reserve" | "confirm" | "release" | "renew";

export interface UsageCommand {
  action: UsageAction;
  amount: number;
  idempotencyKey: string;
}

export type UsageDecision =
  | { status: "applied"; bucket: UsageBucket }
  | { status: "duplicate"; bucket: UsageBucket }
  | {
      status: "rejected";
      code: "invalid" | "not_included" | "exceeded" | "unknown_reservation";
      bucket: UsageBucket;
    };

export class UsageConflictError extends Error {
  constructor() {
    super("cota em atualização");
    this.name = "UsageConflictError";
  }
}

function copy(bucket: UsageBucket): UsageBucket {
  return { ...bucket };
}

function whole(amount: number): boolean {
  return Number.isInteger(amount) && amount >= 0;
}

/** Decide a cota sem gravar. A entrada não é alterada. */
export function decideUsage(
  bucket: UsageBucket,
  command: UsageCommand,
): UsageDecision {
  const current = copy(bucket);
  if (!whole(command.amount) || command.idempotencyKey.trim().length < 8) {
    return { status: "rejected", code: "invalid", bucket: current };
  }
  if (command.action !== "renew" && command.amount < 1) {
    return { status: "rejected", code: "invalid", bucket: current };
  }
  if (
    command.action === "reserve" &&
    !bucket.unlimited &&
    bucket.included === 0
  ) {
    return { status: "rejected", code: "not_included", bucket: current };
  }

  if (command.action === "reserve") {
    const next = bucket.used + bucket.reserved + command.amount;
    if (!bucket.unlimited && next > bucket.included) {
      return { status: "rejected", code: "exceeded", bucket: current };
    }
    return {
      status: "applied",
      bucket: { ...current, reserved: bucket.reserved + command.amount },
    };
  }

  if (command.action === "confirm" || command.action === "release") {
    if (bucket.reserved < command.amount) {
      return {
        status: "rejected",
        code: "unknown_reservation",
        bucket: current,
      };
    }
    const reserved = bucket.reserved - command.amount;
    const used =
      command.action === "confirm" ? bucket.used + command.amount : bucket.used;
    return { status: "applied", bucket: { ...current, reserved, used } };
  }

  return {
    status: "applied",
    bucket: { ...current, used: 0, reserved: 0 },
  };
}

interface BalanceRow {
  id: string;
  metric: string;
  included: number;
  unlimited: boolean;
  used: number;
  reserved: number;
}

interface EventRow {
  status: "applied" | "rejected";
  code: string | null;
}

export interface UsageDb {
  saasMarketplaceUsageBalance: {
    findUnique(args: {
      where: {
        organizationId_productKey_moduleKey_metric_cycleKey: {
          organizationId: string;
          productKey: string;
          moduleKey: string;
          metric: string;
          cycleKey: string;
        };
      };
    }): Promise<BalanceRow | null>;
    create(args: {
      data: {
        organizationId: string;
        productKey: string;
        moduleKey: string;
        metric: string;
        cycleKey: string;
        included: number;
        unlimited: boolean;
        used: number;
        reserved: number;
      };
    }): Promise<BalanceRow>;
    updateMany(args: {
      where: { id: string; used: number; reserved: number };
      data: {
        included: number;
        unlimited: boolean;
        used: number;
        reserved: number;
      };
    }): Promise<{ count: number }>;
  };
  saasMarketplaceUsageEvent: {
    findUnique(args: {
      where: { idempotencyKey: string };
    }): Promise<EventRow | null>;
    create(args: {
      data: {
        balanceId: string;
        idempotencyKey: string;
        action: string;
        amount: number;
        status: "applied" | "rejected";
        code: string | null;
      };
    }): Promise<EventRow>;
  };
  $transaction<T>(run: (tx: UsageDb) => Promise<T>): Promise<T>;
}

export interface UsageCommit {
  organizationId: string;
  productKey: string;
  moduleKey: string;
  metric: string;
  cycleKey: string;
  included: number;
  unlimited: boolean;
  command: UsageCommand;
}

function bucketFrom(row: BalanceRow): UsageBucket {
  return {
    metric: row.metric,
    included: row.included,
    unlimited: row.unlimited,
    used: row.used,
    reserved: row.reserved,
  };
}

/**
 * Aplica uma decisão. Se outra gravação mudou o saldo no meio, falha
 * sem registrar o evento, para a chamada poder repetir.
 */
export async function commitUsage(
  db: UsageDb,
  input: UsageCommit,
): Promise<UsageDecision> {
  return db.$transaction(async (tx) => {
    const key = {
      organizationId: input.organizationId,
      productKey: input.productKey,
      moduleKey: input.moduleKey,
      metric: input.metric,
      cycleKey: input.cycleKey,
    };
    const seen = await tx.saasMarketplaceUsageEvent.findUnique({
      where: { idempotencyKey: input.command.idempotencyKey },
    });
    let row = await tx.saasMarketplaceUsageBalance.findUnique({
      where: { organizationId_productKey_moduleKey_metric_cycleKey: key },
    });
    if (!row) {
      row = await tx.saasMarketplaceUsageBalance.create({
        data: {
          ...key,
          included: input.included,
          unlimited: input.unlimited,
          used: 0,
          reserved: 0,
        },
      });
    }
    if (seen) return { status: "duplicate", bucket: bucketFrom(row) };

    const decision = decideUsage(
      {
        metric: row.metric,
        included: input.included,
        unlimited: input.unlimited,
        used: row.used,
        reserved: row.reserved,
      },
      input.command,
    );
    if (decision.status === "applied") {
      const updated = await tx.saasMarketplaceUsageBalance.updateMany({
        where: { id: row.id, used: row.used, reserved: row.reserved },
        data: {
          included: input.included,
          unlimited: input.unlimited,
          used: decision.bucket.used,
          reserved: decision.bucket.reserved,
        },
      });
      if (updated.count !== 1) throw new UsageConflictError();
    }
    await tx.saasMarketplaceUsageEvent.create({
      data: {
        balanceId: row.id,
        idempotencyKey: input.command.idempotencyKey,
        action: input.command.action,
        amount: input.command.amount,
        status: decision.status === "applied" ? "applied" : "rejected",
        code: decision.status === "rejected" ? decision.code : null,
      },
    });
    return decision;
  });
}
