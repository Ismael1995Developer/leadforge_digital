/**
 * Política de período de teste por produto (Feature-048.1).
 *
 * O trial é a "promoção" da versão da oferta: os módulos e a duração máxima
 * ficam congelados no snapshot. Esta política decide, no momento da concessão,
 * SE concede e QUANTOS dias (1 a 90, nunca mais que a versão). Só inserção;
 * vale a linha de maior `seq` cuja vigência já começou. Sem linha = como
 * sempre foi: trial ligado, com os dias da versão. Trial em andamento nunca é
 * encurtado: a data final já está gravada em `SaasPromotionGrant.endsAt`.
 */

import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { TooManyRequestsError } from "@backend/lib/api-errors";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { SaasCatalogError } from "./publication";
import { currentSignupRelease } from "./release";
import type { SaasProductKey } from "./types";

export const TRIAL_MIN_DAYS = 1;
export const TRIAL_MAX_DAYS = 90;
export const TRIAL_REASON_MIN = 10;

export interface TrialPolicy {
  enabled: boolean;
  /** Dias pedidos pelo Master; nulo = os dias da versão. */
  durationDays: number | null;
  /** `default` = nenhuma linha vigente (comportamento de sempre). */
  source: "default" | "policy";
}

export interface PolicyRow {
  seq: number;
  enabled: boolean;
  durationDays: number | null;
  effectiveFrom: Date | null;
}

/** Regra pura: a última linha vigente agora; sem nenhuma, o padrão de sempre. */
export function pickTrialPolicy(
  rows: readonly PolicyRow[],
  now: Date,
): TrialPolicy {
  const current = rows
    .filter((r) => !r.effectiveFrom || r.effectiveFrom <= now)
    .sort((a, b) => b.seq - a.seq)[0];
  if (!current) return { enabled: true, durationDays: null, source: "default" };
  return {
    enabled: current.enabled,
    durationDays: current.durationDays,
    source: "policy",
  };
}

/**
 * Dias de trial que a concessão deve dar. Desligado = 0. Ligado = o pedido,
 * limitado à duração da versão (a versão é o teto, nunca o piso).
 */
export function effectiveTrialDays(
  policy: TrialPolicy,
  versionDays: number,
): number {
  if (!policy.enabled) return 0;
  const asked = policy.durationDays ?? versionDays;
  return Math.max(0, Math.min(asked, versionDays, TRIAL_MAX_DAYS));
}

type Db = Pick<typeof prisma, "saasTrialPolicy" | "saasProduct"> &
  Parameters<typeof currentSignupRelease>[0];

export async function resolveTrialPolicy(
  db: Pick<typeof prisma, "saasTrialPolicy">,
  productId: string,
  now: Date = new Date(),
): Promise<TrialPolicy> {
  const rows = await db.saasTrialPolicy.findMany({
    where: {
      productId,
      OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }],
    },
    orderBy: { seq: "desc" },
    take: 1,
    select: {
      seq: true,
      enabled: true,
      durationDays: true,
      effectiveFrom: true,
    },
  });
  return pickTrialPolicy(rows, now);
}

/** Dias de trial da versão que o cadastro entrega hoje (ou a mais recente publicada). */
async function versionPromotionDays(
  db: Db,
  productKey: SaasProductKey,
  now: Date,
): Promise<{ productId: string; days: number | null }> {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  const release = await currentSignupRelease(db, productKey, now);
  const version = await (
    db as unknown as {
      saasOfferVersion: typeof prisma.saasOfferVersion;
    }
  ).saasOfferVersion.findFirst({
    where: release
      ? { id: release.offerVersionId }
      : { productId: product.id, publishedAt: { not: null } },
    orderBy: { versionNumber: "desc" },
    select: { snapshot: true },
  });
  const days = (
    version?.snapshot as { promotion?: { durationDays?: unknown } } | null
  )?.promotion?.durationDays;
  return {
    productId: product.id,
    days: typeof days === "number" && days > 0 ? days : null,
  };
}

export interface TrialPolicyView {
  productKey: SaasProductKey;
  enabled: boolean;
  /** Dias pedidos (nulo = os da versão). */
  durationDays: number | null;
  /** Dias da versão (teto). Nulo = a versão não tem trial. */
  versionDays: number | null;
  /** O que o próximo cadastro recebe de fato. */
  effectiveDays: number;
  source: "default" | "policy";
  /** Mudança agendada ainda não vigente, se houver. */
  pending: {
    enabled: boolean;
    durationDays: number | null;
    effectiveFrom: string;
  } | null;
  history: Array<{
    seq: number;
    enabled: boolean;
    durationDays: number | null;
    reason: string;
    effectiveFrom: string | null;
    createdAt: string;
  }>;
}

export async function getTrialPolicyView(
  db: Db,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<TrialPolicyView> {
  const { productId, days } = await versionPromotionDays(db, productKey, now);
  const [policy, rows] = await Promise.all([
    resolveTrialPolicy(db, productId, now),
    db.saasTrialPolicy.findMany({
      where: { productId },
      orderBy: { seq: "desc" },
      take: 10,
    }),
  ]);
  const future = rows
    .filter((r) => r.effectiveFrom && r.effectiveFrom > now)
    .sort((a, b) => b.seq - a.seq)[0];
  return {
    productKey,
    enabled: policy.enabled,
    durationDays: policy.durationDays,
    versionDays: days,
    effectiveDays: effectiveTrialDays(policy, days ?? 0),
    source: policy.source,
    pending: future
      ? {
          enabled: future.enabled,
          durationDays: future.durationDays,
          effectiveFrom: future.effectiveFrom!.toISOString(),
        }
      : null,
    history: rows.map((r) => ({
      seq: r.seq,
      enabled: r.enabled,
      durationDays: r.durationDays,
      reason: r.reason,
      effectiveFrom: r.effectiveFrom?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function setTrialPolicy(input: {
  productKey: SaasProductKey;
  actorId: string;
  enabled: boolean;
  durationDays?: number | null;
  reason: string;
  effectiveFrom?: Date | null;
  now?: Date;
}): Promise<{ changed: boolean; view: TrialPolicyView }> {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < TRIAL_REASON_MIN) {
    throw new SaasCatalogError(
      "RELEASE_INVALID",
      "informe o motivo (mín. 10 caracteres)",
    );
  }
  const days = input.enabled ? (input.durationDays ?? null) : null;
  if (
    days !== null &&
    (!Number.isInteger(days) || days < TRIAL_MIN_DAYS || days > TRIAL_MAX_DAYS)
  ) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      `o trial vai de ${TRIAL_MIN_DAYS} a ${TRIAL_MAX_DAYS} dias`,
    );
  }
  if (input.effectiveFrom && input.effectiveFrom <= now) {
    throw new SaasCatalogError(
      "RELEASE_INVALID",
      "a vigência precisa ser futura (deixe em branco para valer agora)",
    );
  }
  const allowed = await consumeSharedRateLimit(
    `saas-trial-policy:${input.actorId}`,
    10,
    60_000,
  );
  if (!allowed.ok) throw new TooManyRequestsError();

  const changed = await saasTransaction(prisma, async (tx) => {
    const { productId, days: versionDays } = await versionPromotionDays(
      tx,
      input.productKey,
      now,
    );
    if (days !== null && versionDays !== null && days > versionDays) {
      throw new SaasCatalogError(
        "PROMOTION_WINDOW",
        `a versão da oferta tem no máximo ${versionDays} dias de trial`,
      );
    }
    // Um alterador por produto por vez: duplo clique e dois Masters convergem.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-trial-policy:${productId}`})::bigint)`;
    if (!input.effectiveFrom) {
      const current = await resolveTrialPolicy(tx, productId, now);
      // Já é exatamente isto: não grava linha nova.
      if (
        current.source === "policy" &&
        current.enabled === input.enabled &&
        current.durationDays === days
      ) {
        return false;
      }
      if (current.source === "default" && input.enabled && days === null) {
        return false;
      }
    }
    await tx.saasTrialPolicy.create({
      data: {
        productId,
        enabled: input.enabled,
        durationDays: days,
        actorUserId: input.actorId,
        reason,
        effectiveFrom: input.effectiveFrom ?? null,
      },
    });
    return true;
  });

  const view = await getTrialPolicyView(prisma, input.productKey, now);
  if (changed) {
    // Trilha depois do commit; nunca lança. Só chaves, número e motivo.
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.trial_policy_changed",
      message: `Trial de ${input.productKey}: ${
        input.enabled ? `ligado${days ? ` (${days} dias)` : ""}` : "desligado"
      }`,
      userId: input.actorId,
      metadata: {
        productKey: input.productKey,
        enabled: input.enabled,
        durationDays: days,
        reason,
      },
    });
  }
  return { changed, view };
}
