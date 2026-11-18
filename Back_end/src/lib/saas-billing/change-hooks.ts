/**
 * Ganchos de mudança de plano e complementos que a assinatura chama dentro da
 * própria transação (Feature-015.5). Ficam fora de `changes.ts` para
 * `repository.ts` poder importá-los sem ciclo.
 */

import type { Prisma } from "@prisma/client";
import { addonKeyOfLine, addonLineQuantity } from "./pricing";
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
  now: Date = new Date(),
): Promise<string[]> {
  const rows = await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId, status: { in: ["scheduled", "active"] } },
    select: {
      id: true,
      addonKey: true,
      status: true,
      activation: true,
      changeId: true,
      effectiveFromPeriodStart: true,
    },
  });
  const keys: string[] = [];
  for (const row of rows) {
    if (row.status === "scheduled" && row.activation === "immediate") {
      // 042.3b: a parte proporcional não foi paga até a renovação. A unidade
      // não chega a valer: cancela a unidade, o pedido e a contratação, sem
      // direito e sem cobrança. (Pix pago depois disso vira pendência de
      // conciliação, para estorno.)
      await cancelImmediateUnit(tx, row, now);
      continue;
    }
    if (
      row.status === "scheduled" &&
      row.effectiveFromPeriodStart.getTime() !== periodStart.getTime()
    ) {
      throw new SaasBillingError(
        "CHANGE_NOT_ALLOWED",
        "complemento agendado para outro período",
      );
    }
    // 042.3a: uma ocorrência por unidade; o preço agrupa em quantidade.
    keys.push(row.addonKey);
  }
  return keys;
}

/**
 * 042.3b: cancela uma unidade de ativação imediata ainda não paga — a unidade,
 * a contratação e o pedido proporcional aberto, na transação do chamador.
 */
export async function cancelImmediateUnit(
  tx: Tx,
  row: { id: string; changeId: string },
  now: Date,
): Promise<void> {
  await tx.saasServiceOrder.updateMany({
    where: { addonId: row.id, status: "open" },
    data: { status: "cancelled", cancelledAt: now },
  });
  await tx.saasSubscriptionAddon.updateMany({
    where: { id: row.id, status: "scheduled" },
    data: { status: "cancelled" },
  });
  await tx.saasSubscriptionChange.updateMany({
    where: { id: row.changeId, status: "scheduled" },
    data: { status: "cancelled", resolvedAt: now },
  });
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
  // 042.3a: chave → unidades pagas nesta cobrança.
  const paidUnits = paidAddonUnits(charge.lines);
  const rows = await tx.saasSubscriptionAddon.findMany({
    where: {
      subscriptionId,
      status: { in: ["scheduled", "removal_scheduled"] },
    },
    orderBy: [{ addonKey: "asc" }, { unit: "asc" }],
  });
  // 042.3a: por CONTAGEM — as unidades ativas da chave (inclusive as que já
  // valiam por pagamento imediato) mais as que ativam agora não passam da
  // quantidade paga. Número de unidade pode ter buraco (unidade cancelada).
  const activeUnits = new Map<string, number>();
  for (const row of await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId, status: "active" },
    select: { addonKey: true },
  })) {
    activeUnits.set(row.addonKey, (activeUnits.get(row.addonKey) ?? 0) + 1);
  }
  for (const row of rows) {
    const alreadyActive = activeUnits.get(row.addonKey) ?? 0;
    if (
      row.status === "scheduled" &&
      row.activation === "renewal" &&
      row.effectiveFromPeriodStart.getTime() === charge.periodStart.getTime() &&
      alreadyActive < (paidUnits.get(row.addonKey) ?? 0)
    ) {
      activeUnits.set(row.addonKey, alreadyActive + 1);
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

/** 042.3a: chave do complemento → unidades que a cobrança paga. */
function paidAddonUnits(lines: Prisma.JsonValue): Map<string, number> {
  const units = new Map<string, number>();
  if (Array.isArray(lines)) {
    for (const line of lines) {
      if (line && typeof line === "object" && !Array.isArray(line)) {
        const record = line as Record<string, unknown>;
        const code = record.code;
        const key = typeof code === "string" ? addonKeyOfLine(code) : null;
        if (key) {
          units.set(
            key,
            Math.max(units.get(key) ?? 0, addonLineQuantity(record)),
          );
        }
      }
    }
  }
  return units;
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
  // 042.3a: a cobrança cobre N unidades da chave; ficam as N de menor número.
  const covered = paidAddonUnits(input.charge.lines);
  const active = await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId: input.subscriptionId, status: "active" },
    orderBy: [{ addonKey: "asc" }, { unit: "asc" }],
  });
  const kept = new Map<string, number>();
  const ended: string[] = [];
  for (const row of active) {
    const used = kept.get(row.addonKey) ?? 0;
    if (used < (covered.get(row.addonKey) ?? 0)) {
      kept.set(row.addonKey, used + 1);
      continue;
    }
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
  // 042.3b: a parte proporcional ainda aberta não é mais cobrável.
  await tx.saasServiceOrder.updateMany({
    where: {
      status: "open",
      addon: { is: { subscriptionId, status: "scheduled" } },
    },
    data: { status: "cancelled", cancelledAt: now },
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
