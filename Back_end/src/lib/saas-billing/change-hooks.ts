/**
 * Ganchos de mudança de plano e complementos que a assinatura chama dentro da
 * própria transação (Feature-015.5). Ficam fora de `changes.ts` para
 * `repository.ts` poder importá-los sem ciclo.
 */

import type { Prisma } from "@prisma/client";
import { addonKeyOfLine } from "./pricing";
import { SaasBillingError } from "./types";

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------

/**
 * Cobrança de renovação: pacote já vem de `pendingPackageCode ?? packageCode`;
 * aqui entram os complementos que continuam ou começam nesse período. Os que
 * têm remoção agendada ficam de fora.
 */
export async function addonKeysForRenewal(
  tx: Tx,
  subscriptionId: string,
  periodStart: Date,
): Promise<string[]> {
  const rows = await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId, status: { in: ["scheduled", "active"] } },
    select: { addonKey: true, status: true, effectiveFromPeriodStart: true },
  });
  for (const row of rows) {
    if (
      row.status === "scheduled" &&
      row.effectiveFromPeriodStart.getTime() !== periodStart.getTime()
    ) {
      throw new SaasBillingError(
        "CHANGE_NOT_ALLOWED",
        "complemento agendado para outro período",
      );
    }
  }
  return rows.map((row) => row.addonKey);
}

/**
 * Cobrança do período paga: o que estava agendado passa a valer e o que saía
 * termina. Os direitos aparecem porque o pacote e as linhas já estão pagos.
 */
export async function settleChangesOnPayment(
  tx: Tx,
  input: {
    subscriptionId: string;
    charge: {
      id: string;
      periodStart: Date;
      lines: Prisma.JsonValue;
    };
    packageChanged: boolean;
    now: Date;
  },
): Promise<void> {
  const { subscriptionId, charge, now } = input;
  if (input.packageChanged) {
    await tx.saasSubscriptionChange.updateMany({
      where: { subscriptionId, kind: "plan_change", status: "scheduled" },
      data: { status: "applied", resolvedAt: now, resolvedChargeId: charge.id },
    });
  }
  const paidKeys = new Set<string>();
  if (Array.isArray(charge.lines)) {
    for (const line of charge.lines) {
      if (line && typeof line === "object" && !Array.isArray(line)) {
        const code = (line as Record<string, unknown>).code;
        const key = typeof code === "string" ? addonKeyOfLine(code) : null;
        if (key) paidKeys.add(key);
      }
    }
  }
  const rows = await tx.saasSubscriptionAddon.findMany({
    where: {
      subscriptionId,
      status: { in: ["scheduled", "removal_scheduled"] },
    },
  });
  for (const row of rows) {
    if (row.status === "scheduled" && paidKeys.has(row.addonKey)) {
      await tx.saasSubscriptionAddon.update({
        where: { id: row.id },
        data: { status: "active", startedAt: charge.periodStart },
      });
      await tx.saasSubscriptionChange.update({
        where: { id: row.changeId },
        data: {
          status: "applied",
          resolvedAt: now,
          resolvedChargeId: charge.id,
        },
      });
    } else if (row.status === "removal_scheduled") {
      await tx.saasSubscriptionAddon.update({
        where: { id: row.id },
        data: { status: "ended", endsAt: charge.periodStart },
      });
      await tx.saasSubscriptionChange.updateMany({
        where: {
          subscriptionId,
          kind: "addon_remove",
          addonKey: row.addonKey,
          status: "scheduled",
        },
        data: {
          status: "applied",
          resolvedAt: now,
          resolvedChargeId: charge.id,
        },
      });
    }
  }
}

function paidAddonKeys(lines: Prisma.JsonValue): Set<string> {
  const keys = new Set<string>();
  if (Array.isArray(lines)) {
    for (const line of lines) {
      if (line && typeof line === "object" && !Array.isArray(line)) {
        const code = (line as Record<string, unknown>).code;
        const key = typeof code === "string" ? addonKeyOfLine(code) : null;
        if (key) keys.add(key);
      }
    }
  }
  return keys;
}

/**
 * Antes de marcar a cobrança como paga: complemento ativo que a cobrança não
 * traz não pode continuar valendo (direito sem cobrança). Encerra o complemento
 * e devolve as chaves; quem chama grava a trilha e a pendência. O banco também
 * recusa pagar a cobrança com complemento ativo descoberto.
 */
export async function endUncoveredAddons(
  tx: Tx,
  input: {
    subscriptionId: string;
    charge: { periodStart: Date; lines: Prisma.JsonValue };
  },
): Promise<string[]> {
  const covered = paidAddonKeys(input.charge.lines);
  const active = await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId: input.subscriptionId, status: "active" },
  });
  const ended: string[] = [];
  for (const row of active) {
    if (covered.has(row.addonKey)) continue;
    await tx.saasSubscriptionAddon.update({
      where: { id: row.id },
      data: { status: "ended", endsAt: input.charge.periodStart },
    });
    ended.push(row.addonKey);
  }
  return ended;
}

/**
 * O pacote agendado foi zerado por outro caminho (ex.: pedido de cancelamento
 * da assinatura): o registro do agendamento não pode ficar como `scheduled`.
 */
export async function cancelScheduledPlanChange(
  tx: Tx,
  input: { subscriptionId: string; now: Date },
): Promise<void> {
  await tx.saasSubscriptionChange.updateMany({
    where: {
      subscriptionId: input.subscriptionId,
      kind: "plan_change",
      status: "scheduled",
    },
    data: { status: "cancelled", resolvedAt: input.now },
  });
}

/** Assinatura terminal: nada fica agendado nem ativo; o histórico permanece. */
export async function closeChangesOnTerminal(
  tx: Tx,
  input: { subscriptionId: string; now: Date },
): Promise<void> {
  const { subscriptionId, now } = input;
  await tx.saasSubscriptionChange.updateMany({
    where: { subscriptionId, status: "scheduled" },
    data: { status: "cancelled", resolvedAt: now },
  });
  await tx.saasSubscriptionAddon.updateMany({
    where: { subscriptionId, status: "scheduled" },
    data: { status: "cancelled" },
  });
  await tx.saasSubscriptionAddon.updateMany({
    where: { subscriptionId, status: { in: ["active", "removal_scheduled"] } },
    data: { status: "ended", endsAt: now },
  });
}
