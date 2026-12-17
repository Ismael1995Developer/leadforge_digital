/**
 * Simulação, agendamento e cancelamento de transições de versão
 * (Feature-015.6.2). NADA aqui troca `offerVersionId`: a aplicação é da
 * 015.6.3 e o banco recusa o estado `applied` por enquanto.
 *
 * - `simulateTransitions` roda em transação SOMENTE LEITURA: qualquer escrita
 *   acidental falha, então a simulação não tem efeito colateral.
 * - `scheduleTransition` e `cancelTransition` rodam sob os locks já existentes,
 *   sempre nesta ordem: `saas-sub-intent:<org>:<produto>` e depois
 *   `saas-sub:<id>`. Nenhum caminho do billing pega as duas na ordem inversa.
 * - Autoria só de Master humano, ativo e com 2FA (conferida aqui e no banco).
 * - Preço maior (D29) nasce como proposta e só vira agendada com o
 *   consentimento do titular (`version-consent.ts`).
 */

import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import { currentMigrationTarget } from "../saas-catalog/release";
import type { SaasProductKey } from "../saas-catalog/types";
import { priceAddonLine, priceCharge } from "./pricing";
import { lockIntent, lockSubscription } from "./locks";
import { SaasBillingError, type SaasPricedPackageCode } from "./types";
import {
  planVersionTransition,
  type PlanResult,
  type PlannerSubscription,
} from "./version-planner";
import { saasTransaction } from "./transaction";

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

export const PROPOSAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SIMULATION_TIMEOUT_MS = 20_000;
export const PROPOSAL_EXPIRED_REASON = "proposal_expired";
const MIN_REASON = 10;
const LIVE = ["proposed", "scheduled"] as const;
const LIVE_ADDON = ["scheduled", "active", "removal_scheduled"] as const;
const TERMINAL = ["ended", "refunded", "abandoned"] as const;

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export async function assertTransitionActor(
  db: Db,
  actorUserId: string,
): Promise<void> {
  const actor = await db.user.findUnique({
    where: { id: actorUserId },
    select: {
      active: true,
      kind: true,
      isMasterAdmin: true,
      twoFactorEnabled: true,
    },
  });
  if (
    !actor?.active ||
    actor.kind !== "HUMAN" ||
    !actor.isMasterAdmin ||
    !actor.twoFactorEnabled
  ) {
    throw new SaasBillingError(
      "TRANSITION_FORBIDDEN",
      "só um Master humano, ativo e com 2FA agenda transição",
    );
  }
}

function assertReason(reason: string): string {
  const text = reason.trim();
  if (text.length < MIN_REASON) {
    throw new SaasBillingError(
      "TRANSITION_FORBIDDEN",
      "a transição exige um motivo escrito",
    );
  }
  return text;
}

// ---------------------------------------------------------------------------
// Leitura do contexto e plano
// ---------------------------------------------------------------------------

export interface PlanContext {
  productId: string;
  fromVersionId: string;
  toVersionId: string | null;
  subscriptionId: string | null;
  plan: PlanResult;
}

function noTargetPlan(fromVersionId: string): PlanResult {
  return {
    canSchedule: false,
    blockers: [{ code: "destination_not_released" }],
    notices: [],
    effective: { kind: "immediate", at: null, shifted: false },
    price: null,
    requiresConsent: false,
    legacyModules: [],
    quoteHash: sha256(`saas-transition-no-target:${fromVersionId}`),
  };
}

/** Lê tudo e planeja. Só leitura: serve a simulação e o agendamento. */
export async function planFor(
  db: Db,
  input: { organizationId: string; productKey: SaasProductKey; now: Date },
): Promise<PlanContext> {
  const product = await db.saasProduct.findUnique({
    where: { key: input.productKey },
    select: { id: true },
  });
  if (!product) throw new SaasBillingError("NOT_BOUND", "produto inexistente");
  const binding = await db.saasOrganizationProduct.findFirst({
    where: { organizationId: input.organizationId, productId: product.id },
    include: { offerVersion: true },
  });
  if (!binding) {
    throw new SaasBillingError("NOT_BOUND", "organização sem este produto");
  }
  const fromVersionId = binding.offerVersionId;

  const target = await currentMigrationTarget(db, input.productKey, input.now);
  const toVersion = target
    ? await db.saasOfferVersion.findUnique({
        where: { id: target.offerVersionId },
      })
    : null;
  if (!target || !toVersion) {
    return {
      productId: product.id,
      fromVersionId,
      toVersionId: null,
      subscriptionId: null,
      plan: noTargetPlan(fromVersionId),
    };
  }

  const sub = await db.saasSubscription.findFirst({
    where: {
      organizationId: input.organizationId,
      productId: product.id,
      status: { notIn: [...TERMINAL] },
    },
  });
  let subscription: PlannerSubscription | null = null;
  if (sub) {
    const [addons, openCharge] = await Promise.all([
      db.saasSubscriptionAddon.findMany({
        where: { subscriptionId: sub.id, status: { in: [...LIVE_ADDON] } },
        select: { addonKey: true, status: true },
      }),
      db.saasCharge.findFirst({
        where: { subscriptionId: sub.id, status: "open" },
        select: { periodEnd: true },
      }),
    ]);
    subscription = {
      status: sub.status,
      packageCode: sub.packageCode,
      pendingPackageCode: sub.pendingPackageCode,
      billingCycle: sub.billingCycle,
      currentPeriodEnd: sub.currentPeriodEnd,
      openChargePeriodEnd: openCharge?.periodEnd ?? null,
      addons,
    };
  }
  const promotion = await db.saasPromotionGrant.findUnique({
    where: {
      organizationId_productId: {
        organizationId: input.organizationId,
        productId: product.id,
      },
    },
    select: { endsAt: true },
  });
  // D25: ativação paga em qualquer versão encerrou a promoção para sempre.
  const everPaid =
    (await db.saasSubscription.count({
      where: {
        organizationId: input.organizationId,
        productId: product.id,
        status: { notIn: ["pending_payment", "abandoned"] },
      },
    })) > 0;
  const [packages, addonGrants] = await Promise.all([
    db.saasPackageAssignment.count({
      where: {
        organizationId: input.organizationId,
        productId: product.id,
        offerVersionId: fromVersionId,
      },
    }),
    db.saasAddonGrant.count({
      where: {
        organizationId: input.organizationId,
        productId: product.id,
        offerVersionId: fromVersionId,
      },
    }),
  ]);

  const plan = planVersionTransition({
    now: input.now,
    organizationId: input.organizationId,
    productId: product.id,
    fromVersionId,
    toVersionId: toVersion.id,
    from: parseOfferSnapshot(binding.offerVersion.snapshot),
    to: parseOfferSnapshot(toVersion.snapshot),
    toReleased: true,
    subscriptionId: sub?.id ?? null,
    subscription,
    promotionEndsAt: promotion?.endsAt ?? null,
    promotionForfeited: everPaid,
    simulatedGrants: packages + addonGrants,
  });
  return {
    productId: product.id,
    fromVersionId,
    toVersionId: toVersion.id,
    subscriptionId: sub?.id ?? null,
    plan,
  };
}

export function serializePlan(plan: PlanResult) {
  return {
    canSchedule: plan.canSchedule,
    blockers: plan.blockers,
    notices: plan.notices,
    effective: {
      kind: plan.effective.kind,
      at: plan.effective.at?.toISOString() ?? null,
      shifted: plan.effective.shifted,
    },
    price: plan.price,
    requiresConsent: plan.requiresConsent,
    legacyModules: plan.legacyModules,
    quoteHash: plan.quoteHash,
  };
}

// ---------------------------------------------------------------------------
// Simulação (somente leitura, em lote)
// ---------------------------------------------------------------------------

export interface SimulationEntry {
  organizationId: string;
  error?: "NOT_BOUND";
  plan?: ReturnType<typeof serializePlan>;
  existing?: { id: string; status: string } | null;
}

export async function simulateTransitions(
  db: PrismaClient,
  input: {
    productKey: SaasProductKey;
    organizationIds: readonly string[];
    now: Date;
  },
): Promise<SimulationEntry[]> {
  return saasTransaction(
    db,
    async (tx) => {
      // Garantia estrutural: qualquer escrita nesta transação falha.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const entries: SimulationEntry[] = [];
      for (const organizationId of [...new Set(input.organizationIds)]) {
        try {
          const context = await planFor(tx, {
            organizationId,
            productKey: input.productKey,
            now: input.now,
          });
          const existing = await tx.saasVersionTransition.findFirst({
            where: {
              organizationId,
              productId: context.productId,
              status: { in: [...LIVE] },
            },
            select: { id: true, status: true },
          });
          entries.push({
            organizationId,
            plan: serializePlan(context.plan),
            existing,
          });
        } catch (error) {
          if (error instanceof SaasBillingError && error.code === "NOT_BOUND") {
            entries.push({ organizationId, error: "NOT_BOUND" });
          } else {
            throw error;
          }
        }
      }
      return entries;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      // Lote de até 50 organizações, ~10 leituras cada, numa só transação: o
      // padrão do Prisma (5 s) não cobre latência de rede de produção.
      timeout: SIMULATION_TIMEOUT_MS,
      maxWait: 5_000,
    },
  );
}

// ---------------------------------------------------------------------------
// Expiração de propostas (P3)
// ---------------------------------------------------------------------------

/**
 * Encerra, sob os locks da organização, as propostas cujo prazo passou sem
 * aceite: `proposed` → `expired`, com instante e motivo na própria linha. É o
 * que libera o índice de transição viva. Quem chama já segura o lock.
 */
export async function expireStaleProposals(
  tx: Tx,
  input: { organizationId: string; productId: string; now: Date },
): Promise<number> {
  const stale = await tx.saasVersionTransition.findMany({
    where: {
      organizationId: input.organizationId,
      productId: input.productId,
      status: "proposed",
      OR: [
        { proposalExpiresAt: { lte: input.now } },
        // Proposta que não foi aceita até a vigência perdeu o objeto.
        { effectiveAt: { lte: input.now } },
      ],
    },
    select: { id: true, proposalExpiresAt: true },
  });
  for (const row of stale) {
    await tx.saasVersionTransition.update({
      where: { id: row.id },
      data: {
        status: "expired",
        expiredAt: input.now,
        expireReason:
          row.proposalExpiresAt && row.proposalExpiresAt <= input.now
            ? PROPOSAL_EXPIRED_REASON
            : "effective_date_passed",
      },
    });
  }
  return stale.length;
}

/**
 * Varredura manual das propostas vencidas (sem cron; quem decide ligar é a
 * 015.6.3). Cada organização na sua transação, na mesma ordem de locks.
 */
export async function expireDueProposals(
  db: PrismaClient,
  now: Date,
): Promise<number> {
  const due = await db.saasVersionTransition.findMany({
    where: {
      status: "proposed",
      OR: [{ proposalExpiresAt: { lte: now } }, { effectiveAt: { lte: now } }],
    },
    select: {
      organizationId: true,
      productId: true,
      product: { select: { key: true } },
    },
    distinct: ["organizationId", "productId"],
    take: 200,
  });
  let total = 0;
  for (const item of due) {
    total += await saasTransaction(db, async (tx) => {
      await lockOrganization(
        tx,
        item.organizationId,
        item.product.key as SaasProductKey,
        item.productId,
      );
      return expireStaleProposals(tx, {
        organizationId: item.organizationId,
        productId: item.productId,
        now,
      });
    });
  }
  return total;
}

// ---------------------------------------------------------------------------
// Agendamento
// ---------------------------------------------------------------------------

export interface ScheduleResult {
  created: boolean;
  transitionId: string;
  status: string;
  requiresConsent: boolean;
  effectiveKind: string;
  effectiveAt: string | null;
  quoteHash: string;
}

function resultOf(
  row: {
    id: string;
    status: string;
    requiresConsent: boolean;
    effectiveKind: string;
    effectiveAt: Date | null;
    quoteHash: string;
  },
  created: boolean,
): ScheduleResult {
  return {
    created,
    transitionId: row.id,
    status: row.status,
    requiresConsent: row.requiresConsent,
    effectiveKind: row.effectiveKind,
    effectiveAt: row.effectiveAt?.toISOString() ?? null,
    quoteHash: row.quoteHash,
  };
}

export async function lockOrganization(
  tx: Tx,
  organizationId: string,
  productKey: SaasProductKey,
  productId: string,
): Promise<void> {
  // Mesma chave da criação de assinatura: nenhuma assinatura nasce no meio.
  await lockIntent(tx, organizationId, productKey);
  const live = await tx.saasSubscription.findFirst({
    where: {
      organizationId,
      productId,
      status: { notIn: [...TERMINAL] },
    },
    select: { id: true },
  });
  if (live) await lockSubscription(tx, live.id);
}

export async function scheduleTransition(
  db: PrismaClient,
  input: {
    productKey: SaasProductKey;
    organizationId: string;
    actorUserId: string;
    reason: string;
    requestKey: string;
    now: Date;
  },
): Promise<ScheduleResult> {
  await assertTransitionActor(db, input.actorUserId);
  const reason = assertReason(input.reason);
  const product = await db.saasProduct.findUnique({
    where: { key: input.productKey },
    select: { id: true },
  });
  if (!product) throw new SaasBillingError("NOT_BOUND", "produto inexistente");
  const idempotencyKey = sha256(
    `saas-transition:${input.organizationId}:${product.id}:${input.requestKey}`,
  );

  return saasTransaction(db, async (tx) => {
    await lockOrganization(
      tx,
      input.organizationId,
      input.productKey,
      product.id,
    );
    return createTransitionLocked(tx, {
      organizationId: input.organizationId,
      productKey: input.productKey,
      productId: product.id,
      actorUserId: input.actorUserId,
      reason,
      idempotencyKey,
      now: input.now,
    });
  });
}

/**
 * Cria a transição com as travas JÁ tomadas (`lockOrganization`). Usado pelo
 * agendamento do Master e pelo preço travado da Feature-075 (`price-lock-job.ts`),
 * que agenda em nome do Master que liberou a versão nova.
 */
export async function createTransitionLocked(
  tx: Tx,
  input: {
    organizationId: string;
    productKey: SaasProductKey;
    productId: string;
    actorUserId: string;
    reason: string;
    idempotencyKey: string;
    now: Date;
  },
): Promise<ScheduleResult> {
  const product = { id: input.productId };
  const reason = input.reason;
  const idempotencyKey = input.idempotencyKey;
  {
    const recorded = await tx.saasVersionTransition.findUnique({
      where: { idempotencyKey },
    });
    if (recorded) return resultOf(recorded, false);

    // Proposta vencida sem aceite sai da vaga por transição de estado auditada
    // (não apenas escondida): só então a vaga do índice é conferida.
    await expireStaleProposals(tx, {
      organizationId: input.organizationId,
      productId: product.id,
      now: input.now,
    });
    const live = await tx.saasVersionTransition.findFirst({
      where: {
        organizationId: input.organizationId,
        productId: product.id,
        status: { in: [...LIVE] },
      },
      select: { id: true },
    });
    if (live) {
      throw new SaasBillingError(
        "TRANSITION_EXISTS",
        "já existe uma transição pendente para esta organização e produto",
      );
    }

    const context = await planFor(tx, {
      organizationId: input.organizationId,
      productKey: input.productKey,
      now: input.now,
    });
    if (!context.plan.canSchedule || !context.toVersionId) {
      throw new SaasBillingError(
        "TRANSITION_BLOCKED",
        "a transição está bloqueada",
        { blockers: context.plan.blockers },
      );
    }
    const { plan } = context;
    const row = await tx.saasVersionTransition.create({
      data: {
        organizationId: input.organizationId,
        productId: product.id,
        subscriptionId: context.subscriptionId,
        fromVersionId: context.fromVersionId,
        toVersionId: context.toVersionId,
        // Preço maior: só o titular, ao consentir, agenda (D29).
        status: plan.requiresConsent ? "proposed" : "scheduled",
        effectiveKind: plan.effective.kind,
        effectiveAt: plan.effective.at,
        plan: serializePlan(plan) as unknown as Prisma.InputJsonValue,
        quoteHash: plan.quoteHash,
        requiresConsent: plan.requiresConsent,
        proposalExpiresAt: plan.requiresConsent
          ? new Date(input.now.getTime() + PROPOSAL_TTL_MS)
          : null,
        actorUserId: input.actorUserId,
        reason,
        requestedAt: input.now,
        idempotencyKey,
      },
    });
    return resultOf(row, true);
  }
}

// ---------------------------------------------------------------------------
// Cancelamento
// ---------------------------------------------------------------------------

export async function cancelTransition(
  db: PrismaClient,
  input: {
    transitionId: string;
    actorUserId: string;
    reason: string;
    requestKey: string;
    now: Date;
  },
): Promise<{ cancelled: true; replay: boolean; transitionId: string }> {
  await assertTransitionActor(db, input.actorUserId);
  const reason = assertReason(input.reason);
  const found = await db.saasVersionTransition.findUnique({
    where: { id: input.transitionId },
    include: { product: { select: { key: true } } },
  });
  if (!found) {
    throw new SaasBillingError("TRANSITION_NOT_FOUND", "transição inexistente");
  }
  const cancelKey = sha256(
    `saas-transition-cancel:${found.id}:${input.requestKey}`,
  );
  return saasTransaction(db, async (tx) => {
    await lockOrganization(
      tx,
      found.organizationId,
      found.product.key as SaasProductKey,
      found.productId,
    );
    const current = await tx.saasVersionTransition.findUniqueOrThrow({
      where: { id: found.id },
    });
    if (current.status === "cancelled" && current.cancelKey === cancelKey) {
      return {
        cancelled: true as const,
        replay: true,
        transitionId: current.id,
      };
    }
    if (current.status !== "proposed" && current.status !== "scheduled") {
      throw new SaasBillingError(
        "TRANSITION_NOT_LIVE",
        "a transição não está pendente",
      );
    }
    // Cobrança de destino emitida: o tratamento financeiro dela não é desta
    // transição, então cancelar é recusado (o banco também recusa).
    if (current.chargeId) {
      throw new SaasBillingError(
        "TRANSITION_CHARGE_ISSUED",
        "a cobrança da nova versão já foi emitida; não dá para cancelar a transição",
      );
    }
    await tx.saasVersionTransition.update({
      where: { id: current.id },
      data: {
        status: "cancelled",
        cancelledAt: input.now,
        cancelledByUserId: input.actorUserId,
        cancelReason: reason,
        cancelKey,
      },
    });
    return {
      cancelled: true as const,
      replay: false,
      transitionId: current.id,
    };
  });
}

// ---------------------------------------------------------------------------
// Compatibilidade das mudanças da 015.5 com uma transição pendente
// ---------------------------------------------------------------------------

/**
 * Enquanto houver transição viva, mudar de plano ou contratar complemento só
 * vale se o destino da transição também comporta a mudança; senão o plano
 * aprovado deixaria de valer. Falha antes de qualquer escrita.
 */
export async function assertCompatibleWithLiveTransition(
  db: Db,
  input: {
    organizationId: string;
    productId: string;
    billingCycle: "monthly" | "yearly";
    packageCode: SaasPricedPackageCode;
    addonKey?: string;
    now: Date;
  },
): Promise<void> {
  const live = await db.saasVersionTransition.findFirst({
    where: {
      organizationId: input.organizationId,
      productId: input.productId,
      OR: [
        { status: "scheduled" },
        // Proposta vencida não prende ninguém (a vaga é liberada na próxima
        // operação sob lock, com registro).
        { status: "proposed", proposalExpiresAt: { gt: input.now } },
      ],
    },
    include: { toVersion: { select: { snapshot: true } } },
  });
  if (!live) return;
  const snapshot = parseOfferSnapshot(live.toVersion.snapshot);
  try {
    priceCharge(snapshot, input.packageCode, input.billingCycle);
    if (input.addonKey) {
      priceAddonLine(
        snapshot,
        input.addonKey,
        input.packageCode,
        input.billingCycle,
      );
    }
  } catch (error) {
    if (error instanceof SaasBillingError) {
      throw new SaasBillingError(
        "TRANSITION_INCOMPATIBLE",
        "a transição de versão pendente não comporta esta mudança; cancele-a antes",
      );
    }
    throw error;
  }
}
