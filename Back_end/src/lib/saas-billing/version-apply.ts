/**
 * Aplicação segura de versões de oferta (Feature-015.6.3, D28–D32).
 *
 * Três momentos, sempre separados:
 *   1. EMISSÃO — a renovação do período em que a transição entra em vigor sai
 *      na versão de destino, mas só se o plano refeito agora ainda vale
 *      (destino, bloqueios D30/D31, consentimento D29 e preço). Se não vale, a
 *      transição é encerrada (`expired`) com motivo, abre-se pendência e a
 *      renovação sai na versão anterior: a renovação nunca fica sem cobrança.
 *   2. PAGAMENTO — confirmar a cobrança rola o período financeiro (e só). Um
 *      pagamento antecipado NÃO muda versão nem direito (D32).
 *   3. VIGÊNCIA — a partir do `periodStart` a versão da assinatura e do vínculo
 *      troca, na mesma transação, e a transição vira `applied`. Quem dispara é
 *      qualquer passagem sob o lock da assinatura (pagamento tardio, job,
 *      mudança de plano): não depende de um cron exato. Mesmo sem ninguém ter
 *      persistido a troca, o resolvedor de direitos já lê a versão da cobrança
 *      paga que cobre `now` (ver `loadEffectiveRights`).
 *
 * Tudo aqui roda na transação do chamador, sob `saas-sub:<id>` (a ordem
 * canônica está em `locks.ts`). Free (sem assinatura) segue caminho explícito
 * e protegido: `applyFreeTransition`, Master com 2FA, sem cobrança.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import type { SaasProductKey } from "../saas-catalog/types";
import { lockSubscription } from "./locks";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import { priceChargeWithAddons } from "./pricing";
import { isTerminal } from "./state-machine";
import {
  SaasBillingError,
  type SaasBillingCycle,
  type SaasPricedPackageCode,
  type PricedCharge,
} from "./types";
import {
  assertTransitionActor,
  lockOrganization,
  planFor,
} from "./version-transition";
import { saasTransaction } from "./transaction";

type Tx = Prisma.TransactionClient;
type EventSource = "provider_webhook" | "job" | "customer" | "admin";

const LOST_CHARGE = ["void", "expired", "refunded", "charged_back"] as const;

// ---------------------------------------------------------------------------
// Trilha: encerramento com motivo + pendência
// ---------------------------------------------------------------------------

/** Causa de uma falha, sem nada que possa vazar (SQL, dados, pilha). */
export interface SafeCause {
  kind: "billing" | "database" | "unknown";
  /** `SaasBillingError.code`, código do Prisma ou SQLSTATE. */
  code: string;
  /** Nome da regra do nosso banco (`saas_*`), quando a mensagem a cita. */
  guard?: string;
}

const GUARD_TOKEN = /\b(saas_[a-z0-9_]{3,60})\b/g;

/**
 * Reduz um erro a um código seguro e curto. Só sai o que é nosso e auditável: o
 * código do erro de negócio, o código do Prisma/SQLSTATE e o nome da regra do
 * gatilho (`saas_…`). A mensagem, o SQL e a pilha nunca entram.
 */
export function safeCause(error: unknown): SafeCause {
  if (error instanceof SaasBillingError) {
    return { kind: "billing", code: error.code };
  }
  if (error && typeof error === "object") {
    const e = error as {
      code?: unknown;
      message?: unknown;
      meta?: { code?: unknown };
    };
    const prisma = typeof e.code === "string" ? e.code.slice(0, 12) : null;
    const sqlstate =
      e.meta && typeof e.meta.code === "string"
        ? e.meta.code.slice(0, 8)
        : null;
    const guard =
      typeof e.message === "string"
        ? [...e.message.matchAll(GUARD_TOKEN)].at(-1)?.[1]
        : undefined;
    if (prisma || sqlstate || guard) {
      return {
        kind: "database",
        code: [prisma, sqlstate].filter(Boolean).join("/") || "db_error",
        ...(guard ? { guard } : {}),
      };
    }
  }
  return { kind: "unknown", code: "unknown" };
}

/** Encerra uma transição agendada com motivo auditável e abre a pendência. */
export async function expireTransition(
  tx: Tx,
  input: {
    transitionId: string;
    subscriptionId: string | null;
    reason: string;
    now: Date;
    chargeId?: string | null;
    cause?: SafeCause;
  },
): Promise<void> {
  const reason = (
    input.cause?.guard ? `${input.reason}:${input.cause.guard}` : input.reason
  ).slice(0, 120);
  await tx.saasVersionTransition.update({
    where: { id: input.transitionId },
    data: { status: "expired", expiredAt: input.now, expireReason: reason },
  });
  await tx.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: input.subscriptionId,
        chargeId: input.subscriptionId ? (input.chargeId ?? null) : null,
        source: "job",
        dedupKey: `transition-expired:${input.transitionId}`,
        type: "version_transition_expired",
        safeFields: {
          transitionId: input.transitionId,
          reason,
          ...(input.cause ? { cause: { ...input.cause } } : {}),
        },
      },
    ],
    skipDuplicates: true,
  });
  await tx.saasReconciliationItem.createMany({
    data: [
      {
        kind: "transition_invalidated",
        dedupKey: `recon:transition_invalidated:${input.transitionId}`,
        subscriptionId: input.subscriptionId,
        chargeId: input.chargeId ?? null,
        detail: {
          transitionId: input.transitionId,
          reason,
          ...(input.cause ? { cause: { ...input.cause } } : {}),
        },
      },
    ],
    skipDuplicates: true,
  });
}

// ---------------------------------------------------------------------------
// 1. Emissão
// ---------------------------------------------------------------------------

export type RenewalVersionDecision =
  | { kind: "none" }
  | {
      kind: "valid";
      transitionId: string;
      toVersionId: string;
      priced: PricedCharge;
    }
  | { kind: "invalid"; transitionId: string; reason: string };

export interface RenewalSubscription {
  id: string;
  organizationId: string;
  productId: string;
  status: string;
  billingCycle: SaasBillingCycle;
}

/**
 * Decide, SEM escrever, em que versão sai a renovação que começa em
 * `periodStart`. Refaz o plano com os dados atuais (hash v2) e confere D28–D31,
 * preço, pacote, ciclo, complementos e consentimento.
 */
export async function evaluateTransitionForRenewal(
  tx: Tx,
  input: {
    sub: RenewalSubscription;
    packageCode: SaasPricedPackageCode;
    addonKeys: readonly string[];
    periodStart: Date;
    now: Date;
  },
): Promise<RenewalVersionDecision> {
  const { sub } = input;
  const t = await tx.saasVersionTransition.findFirst({
    where: {
      subscriptionId: sub.id,
      status: "scheduled",
      chargeId: null,
      effectiveAt: input.periodStart,
    },
  });
  if (!t) return { kind: "none" };
  const invalid = (reason: string): RenewalVersionDecision => ({
    kind: "invalid",
    transitionId: t.id,
    reason,
  });
  if (sub.status !== "active") return invalid("subscription_not_active");

  const product = await tx.saasProduct.findUniqueOrThrow({
    where: { id: sub.productId },
    select: { key: true },
  });
  let fresh: Awaited<ReturnType<typeof planFor>>;
  try {
    fresh = await planFor(tx, {
      organizationId: sub.organizationId,
      productKey: product.key as SaasProductKey,
      now: input.now,
    });
  } catch (error) {
    if (error instanceof SaasBillingError) return invalid("plan_unavailable");
    throw error;
  }
  if (fresh.toVersionId !== t.toVersionId)
    return invalid("destination_changed");
  if (!fresh.plan.canSchedule) {
    return invalid(
      `blocked:${fresh.plan.blockers.map((b) => b.code).join(",")}`,
    );
  }
  if (fresh.plan.effective.at?.getTime() !== t.effectiveAt?.getTime()) {
    return invalid("period_changed");
  }
  if (t.requiresConsent) {
    // Preço maior: só vale o que o titular aceitou, exatamente (hash v2).
    if (!t.consentAt || fresh.plan.quoteHash !== t.consentQuoteHash) {
      return invalid("consent_stale");
    }
  } else if (fresh.plan.price?.increase === true) {
    return invalid("price_increase_without_consent");
  }

  const [toVersion, fromVersion] = await Promise.all([
    tx.saasOfferVersion.findUniqueOrThrow({ where: { id: t.toVersionId } }),
    tx.saasOfferVersion.findUniqueOrThrow({ where: { id: t.fromVersionId } }),
  ]);
  let priced: PricedCharge;
  let source: PricedCharge;
  try {
    priced = priceChargeWithAddons(
      parseOfferSnapshot(toVersion.snapshot),
      input.packageCode,
      sub.billingCycle,
      input.addonKeys,
    );
  } catch (error) {
    if (error instanceof SaasBillingError)
      return invalid("destination_unpriced");
    throw error;
  }
  try {
    source = priceChargeWithAddons(
      parseOfferSnapshot(fromVersion.snapshot),
      input.packageCode,
      sub.billingCycle,
      input.addonKeys,
    );
  } catch (error) {
    if (error instanceof SaasBillingError) return invalid("source_unpriced");
    throw error;
  }
  if (t.requiresConsent) {
    const ceiling = Number(
      (t.consentMeta as { priceNextCents?: unknown } | null)?.priceNextCents,
    );
    if (!Number.isSafeInteger(ceiling) || priced.amountCents > ceiling) {
      return invalid("above_consented_price");
    }
  } else if (priced.amountCents > source.amountCents) {
    return invalid("price_increase_without_consent");
  }
  return {
    kind: "valid",
    transitionId: t.id,
    toVersionId: t.toVersionId,
    priced,
  };
}

/** Associa a cobrança de destino recém-criada à transição (uma vez). */
export async function linkTransitionCharge(
  tx: Tx,
  input: { transitionId: string; chargeId: string; now: Date },
): Promise<void> {
  await tx.saasVersionTransition.update({
    where: { id: input.transitionId },
    data: { chargeId: input.chargeId, issuedAt: input.now },
  });
}

// ---------------------------------------------------------------------------
// 3. Vigência
// ---------------------------------------------------------------------------

/**
 * Antecipa para DENTRO da transação a conferência deferida do banco (assinatura
 * e vínculo na mesma versão). Assim uma divergência aborta com erro aqui, e não
 * só no COMMIT, onde o cliente da transação poderia não vê-la.
 */
async function assertVersionCoherence(tx: Tx): Promise<void> {
  await tx.$executeRaw`SET CONSTRAINTS saas_subscription_version_coherence, saas_binding_version_coherence IMMEDIATE`;
}

export type ApplyOutcome =
  | { outcome: "none" }
  | { outcome: "waiting"; reason: "unpaid" | "not_yet" }
  | { outcome: "applied"; transitionId: string }
  | { outcome: "not_applicable"; transitionId: string; reason: string };

/**
 * Troca a versão da assinatura e do vínculo e marca a transição `applied`, se
 * (e só se) a cobrança de destino está paga e o `periodStart` chegou. Idempotente:
 * sem transição agendada pendente, não faz nada. O chamador segura
 * `saas-sub:<id>`.
 */
export async function applyTransitionIfDue(
  tx: Tx,
  input: { subscriptionId: string; now: Date; source: EventSource },
): Promise<ApplyOutcome> {
  const t = await tx.saasVersionTransition.findFirst({
    where: {
      subscriptionId: input.subscriptionId,
      status: "scheduled",
      chargeId: { not: null },
    },
  });
  if (!t || !t.chargeId || !t.effectiveAt) return { outcome: "none" };
  if (input.now.getTime() < t.effectiveAt.getTime()) {
    return { outcome: "waiting", reason: "not_yet" };
  }
  const [charge, sub] = await Promise.all([
    tx.saasCharge.findUniqueOrThrow({ where: { id: t.chargeId } }),
    tx.saasSubscription.findUniqueOrThrow({
      where: { id: input.subscriptionId },
    }),
  ]);
  if (isTerminal(sub.status)) {
    return { outcome: "none" };
  }
  if (charge.status !== "paid") return { outcome: "waiting", reason: "unpaid" };
  if (
    charge.offerVersionId !== t.toVersionId ||
    sub.offerVersionId !== t.fromVersionId ||
    sub.currentPeriodStart?.getTime() !== charge.periodStart.getTime()
  ) {
    // Estado que nenhum fluxo cria: nada é aplicado, o humano decide.
    await tx.saasReconciliationItem.createMany({
      data: [
        {
          kind: "transition_not_applied",
          dedupKey: `recon:transition_not_applied:${t.id}`,
          subscriptionId: sub.id,
          chargeId: charge.id,
          detail: { transitionId: t.id, reason: "state_mismatch" },
        },
      ],
      skipDuplicates: true,
    });
    return {
      outcome: "not_applicable",
      transitionId: t.id,
      reason: "state_mismatch",
    };
  }

  // Ordem das escritas = ordem exigida pelos guards do banco.
  await tx.saasSubscription.update({
    where: { id: sub.id },
    data: { offerVersionId: t.toVersionId },
  });
  await tx.saasOrganizationProduct.update({
    where: {
      organizationId_productId: {
        organizationId: t.organizationId,
        productId: t.productId,
      },
    },
    data: { offerVersionId: t.toVersionId },
  });
  await tx.saasVersionTransition.update({
    where: { id: t.id },
    data: { status: "applied", appliedAt: input.now },
  });
  await assertVersionCoherence(tx);
  await tx.saasBillingEvent.create({
    data: {
      subscriptionId: sub.id,
      chargeId: charge.id,
      source: input.source,
      dedupKey: `transition-applied:${t.id}`,
      type: "version_transition_applied",
      fromStatus: sub.status,
      toStatus: sub.status,
      safeFields: {
        transitionId: t.id,
        fromVersionId: t.fromVersionId,
        toVersionId: t.toVersionId,
        periodStart: charge.periodStart.toISOString(),
      },
    },
  });
  return { outcome: "applied", transitionId: t.id };
}

/**
 * Cobrança de destino perdida (anulada, expirada, estornada, contestada) ou
 * assinatura terminal: a transição ainda não aplicada é encerrada com motivo.
 * Depois de aplicada, nada se desfaz (estorno segue o fluxo da assinatura).
 */
export async function expireLostTransitions(
  tx: Tx,
  input: { subscriptionId: string; now: Date },
): Promise<number> {
  const rows = await tx.saasVersionTransition.findMany({
    where: { subscriptionId: input.subscriptionId, status: "scheduled" },
  });
  if (rows.length === 0) return 0;
  const sub = await tx.saasSubscription.findUniqueOrThrow({
    where: { id: input.subscriptionId },
    select: { status: true },
  });
  let closed = 0;
  for (const t of rows) {
    let reason: string | null = null;
    if (isTerminal(sub.status)) {
      reason = "subscription_ended";
    } else if (t.chargeId) {
      const charge = await tx.saasCharge.findUniqueOrThrow({
        where: { id: t.chargeId },
        select: { status: true },
      });
      if ((LOST_CHARGE as readonly string[]).includes(charge.status)) {
        reason = `charge_${charge.status}`;
      }
    }
    if (!reason) continue;
    await expireTransition(tx, {
      transitionId: t.id,
      subscriptionId: input.subscriptionId,
      reason,
      now: input.now,
      chargeId: t.chargeId,
    });
    closed += 1;
  }
  return closed;
}

/**
 * Antes de cotar ou pedir uma mudança (015.5): se a vigência já começou e a
 * cobrança de destino está paga, troca a versão agora, sob o lock, numa
 * transação curta. Assim o cliente não fica `CHANGE_LOCKED` esperando um job que
 * pode não ter rodado. Só age sobre assinatura ativa da própria organização
 * (suspensa, em atraso ou terminal não muda de versão por aqui), nunca cria
 * cobrança e não liga job algum. Devolve se aplicou.
 */
export async function settleDueTransition(
  db: PrismaClient,
  input: {
    subscriptionId: string;
    organizationId: string;
    now: Date;
    source: EventSource;
  },
): Promise<boolean> {
  const due = await db.saasVersionTransition.findFirst({
    where: {
      subscriptionId: input.subscriptionId,
      organizationId: input.organizationId,
      status: "scheduled",
      chargeId: { not: null },
      effectiveAt: { lte: input.now },
      subscription: { status: "active" },
    },
    select: { id: true },
  });
  if (!due) return false;
  return saasTransaction(db, async (tx) => {
    await lockSubscription(tx, input.subscriptionId);
    const sub = await tx.saasSubscription.findUnique({
      where: { id: input.subscriptionId },
      select: { status: true },
    });
    if (sub?.status !== "active") return false;
    const outcome = await applyTransitionIfDue(tx, {
      subscriptionId: input.subscriptionId,
      now: input.now,
      source: input.source,
    });
    return outcome.outcome === "applied";
  });
}

// ---------------------------------------------------------------------------
// Varredura (sem agendador): aplica o que já venceu e está pago
// ---------------------------------------------------------------------------

export interface ApplyDueResult {
  mode: SaasBillingMode;
  ran: boolean;
  applied: number;
  failures: string[];
}

export async function applyDueTransitions(
  db: PrismaClient,
  options: { now: Date; mode?: SaasBillingMode; limit?: number },
): Promise<ApplyDueResult> {
  const mode = effectiveSaasBillingMode(options.mode);
  const result: ApplyDueResult = { mode, ran: false, applied: 0, failures: [] };
  if (mode !== "simulated") return result;
  result.ran = true;
  const due = await db.saasVersionTransition.findMany({
    where: {
      status: "scheduled",
      chargeId: { not: null },
      subscriptionId: { not: null },
      effectiveAt: { lte: options.now },
    },
    select: { subscriptionId: true },
    take: options.limit ?? 200,
  });
  for (const row of due) {
    if (!row.subscriptionId) continue;
    try {
      const outcome = await saasTransaction(
        db,
        async (tx) => {
          await lockSubscription(tx, row.subscriptionId!);
          return applyTransitionIfDue(tx, {
            subscriptionId: row.subscriptionId!,
            now: options.now,
            source: "job",
          });
        },
        { timeout: 20_000 },
      );
      if (outcome.outcome === "applied") result.applied += 1;
    } catch (error) {
      result.failures.push(
        `${row.subscriptionId}: ${error instanceof Error ? error.name : "erro"}`,
      );
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Free: caminho explícito e protegido, sem cobrança
// ---------------------------------------------------------------------------

export async function applyFreeTransition(
  db: PrismaClient,
  input: {
    transitionId: string;
    actorUserId: string;
    now: Date;
  },
): Promise<{ applied: true; replay: boolean; transitionId: string }> {
  await assertTransitionActor(db, input.actorUserId);
  const found = await db.saasVersionTransition.findUnique({
    where: { id: input.transitionId },
    include: { product: { select: { key: true } } },
  });
  if (!found) {
    throw new SaasBillingError("TRANSITION_NOT_FOUND", "transição inexistente");
  }
  const productKey = found.product.key as SaasProductKey;
  const outcome = await saasTransaction(db, async (tx) => {
    await lockOrganization(
      tx,
      found.organizationId,
      productKey,
      found.productId,
    );
    const current = await tx.saasVersionTransition.findUniqueOrThrow({
      where: { id: found.id },
    });
    if (current.status === "applied") return { replay: true as const };
    if (current.status !== "scheduled") {
      throw new SaasBillingError(
        "TRANSITION_NOT_LIVE",
        "a transição não está agendada",
      );
    }
    if (
      current.subscriptionId !== null ||
      current.effectiveKind !== "immediate"
    ) {
      throw new SaasBillingError(
        "TRANSITION_NOT_LIVE",
        "só transição imediata, sem assinatura, é aplicada por aqui",
      );
    }
    const live = await tx.saasSubscription.findFirst({
      where: {
        organizationId: current.organizationId,
        productId: current.productId,
        status: { notIn: ["ended", "refunded", "abandoned"] },
      },
      select: { id: true },
    });
    if (live) {
      // Nasceu assinatura depois do agendamento: a transição deixou de valer.
      await expireTransition(tx, {
        transitionId: current.id,
        subscriptionId: null,
        reason: "subscription_created",
        now: input.now,
      });
      return { expired: true as const };
    }
    const fresh = await planFor(tx, {
      organizationId: current.organizationId,
      productKey,
      now: input.now,
    });
    if (!fresh.plan.canSchedule || fresh.toVersionId !== current.toVersionId) {
      throw new SaasBillingError(
        "TRANSITION_BLOCKED",
        "a transição deixou de ser possível",
        { blockers: fresh.plan.blockers },
      );
    }
    await tx.saasOrganizationProduct.update({
      where: {
        organizationId_productId: {
          organizationId: current.organizationId,
          productId: current.productId,
        },
      },
      data: { offerVersionId: current.toVersionId },
    });
    await tx.saasVersionTransition.update({
      where: { id: current.id },
      data: { status: "applied", appliedAt: input.now },
    });
    await assertVersionCoherence(tx);
    await tx.saasBillingEvent.create({
      data: {
        subscriptionId: null,
        source: "admin",
        dedupKey: `transition-applied:${current.id}`,
        type: "version_transition_applied",
        actorUserId: input.actorUserId,
        safeFields: {
          transitionId: current.id,
          fromVersionId: current.fromVersionId,
          toVersionId: current.toVersionId,
        },
      },
    });
    return { replay: false as const };
  });
  if ("expired" in outcome) {
    throw new SaasBillingError(
      "TRANSITION_NOT_LIVE",
      "surgiu uma assinatura; a transição foi encerrada",
    );
  }
  return { applied: true, replay: outcome.replay, transitionId: found.id };
}
