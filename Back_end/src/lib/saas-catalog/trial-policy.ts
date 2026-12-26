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

/**
 * Esta parte é a que o cadastro LÊ: regra pura e leitura da política vigente.
 * Fica sem trilha, sem limite e sem nada da agência de propósito: o catálogo
 * importa este módulo, e rota liberada a tenant não pode alcançar dado da
 * agência por ele. A gestão (ligar, desligar, histórico) mora em
 * `trial-policy-admin.ts`.
 */

import type { PrismaClient } from "@prisma/client";

import { TRIAL_MAX_DAYS, TRIAL_MIN_DAYS } from "./trial-days";

export { TRIAL_MAX_DAYS, TRIAL_MIN_DAYS };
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

export async function resolveTrialPolicy(
  db: Pick<PrismaClient, "saasTrialPolicy">,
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

/** Teto da versão: os dias de promoção congelados no snapshot (0 = sem). */
export async function versionTrialDays(
  db: Pick<PrismaClient, "saasOfferVersion">,
  offerVersionId: string,
): Promise<number> {
  const version = await db.saasOfferVersion.findUnique({
    where: { id: offerVersionId },
    select: { snapshot: true },
  });
  const promotion = (version?.snapshot as { promotion?: unknown } | null)
    ?.promotion as { durationDays?: unknown } | null | undefined;
  return typeof promotion?.durationDays === "number"
    ? promotion.durationDays
    : 0;
}

/**
 * Feature-074.3: dias que uma concessão de TESTE daria agora, com a política
 * vigente e o teto da versão. 0 = sem teste (desligado ou versão sem
 * promoção). Lança se a leitura falhar: quem pede teste nunca recebe uma
 * organização sem teste por erro de leitura.
 */
export async function grantableTrialDays(
  db: Pick<PrismaClient, "saasTrialPolicy" | "saasOfferVersion">,
  input: { productId: string; offerVersionId: string; now: Date },
): Promise<number> {
  const versionDays = await versionTrialDays(db, input.offerVersionId);
  const policy = await resolveTrialPolicy(db, input.productId, input.now);
  return effectiveTrialDays(policy, versionDays);
}
