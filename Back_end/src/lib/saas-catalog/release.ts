/**
 * Liberação de versão de oferta (Feature-015.6.1).
 *
 * Publicar uma versão a cria; liberar é outro ato, explícito e auditado, que
 * diz qual versão o CADASTRO Free entrega a quem chega. Nada aqui troca a
 * versão de uma organização existente, nada migra e nada expõe preço.
 *
 * - Só Master admin humano, ativo e com 2FA libera (conferido aqui e de novo
 *   pelo gatilho do banco, que é quem manda).
 * - Só versão publicada pode ser liberada. Preço comercial (`pricing.stage =
 *   approved`, Feature-022.2) exige `confirmCommercial: true` de quem libera.
 * - `effectiveFrom` (opcional) agenda a vigência: até lá vale a liberação
 *   anterior. Retirar vale na hora e prevalece sobre uma liberação agendada.
 * - Registro só de inserção. Vale a linha de maior `seq` por produto e canal;
 *   sem linha, ou com a última "withdrawn", o cadastro fica indisponível.
 * - Sem lock novo: duas liberações simultâneas gravam duas linhas e a de maior
 *   `seq` vence. Quem lê o cadastro vê sempre uma versão inteira.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { SaasCatalogError } from "./publication";
import type { SaasProductKey } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export const SIGNUP_RELEASE_CHANNEL = "signup_default" as const;
/** Destino das transições de versão (Feature-015.6.2). */
export const MIGRATION_TARGET_CHANNEL = "migration_target" as const;
export type ReleaseChannel =
  typeof SIGNUP_RELEASE_CHANNEL | typeof MIGRATION_TARGET_CHANNEL;
const MIN_REASON = 10;

export interface SignupRelease {
  offerVersionId: string;
  releasedAt: Date;
  /** Vigência agendada (`effectiveFrom`); nula = vale desde `releasedAt`. */
  effectiveFrom: Date | null;
  /** Master que liberou (autor das transições automáticas da Feature-075). */
  actorUserId: string;
  seq: number;
}

export async function assertAuthorizedActor(db: Db, actorUserId: string) {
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
    throw new SaasCatalogError(
      "RELEASE_FORBIDDEN",
      "só um Master humano, ativo e com 2FA libera versão",
    );
  }
}

function assertReason(reason: string): string {
  const text = reason.trim();
  if (text.length < MIN_REASON) {
    throw new SaasCatalogError(
      "RELEASE_INVALID",
      "a liberação exige um motivo escrito",
    );
  }
  return text;
}

async function productIdOf(db: Db, productKey: SaasProductKey) {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  return product.id;
}

/** Libera uma versão publicada para o cadastro. Não migra ninguém. */
export async function releaseSignupVersion(
  tx: Prisma.TransactionClient,
  input: {
    productKey: SaasProductKey;
    offerVersionId: string;
    actorUserId: string;
    reason: string;
    channel?: ReleaseChannel;
    /** Confirmação explícita de que a versão tem preço comercial. */
    confirmCommercial?: boolean;
    effectiveFrom?: Date | null;
  },
): Promise<{ id: string; seq: number }> {
  await assertAuthorizedActor(tx, input.actorUserId);
  const reason = assertReason(input.reason);
  const productId = await productIdOf(tx, input.productKey);
  const version = await tx.saasOfferVersion.findFirst({
    where: { id: input.offerVersionId, productId },
    select: { limitsApproved: true, publishedAt: true, snapshot: true },
  });
  if (!version) {
    throw new SaasCatalogError("RELEASE_INVALID", "versão de outro produto");
  }
  if (!version.limitsApproved || !version.publishedAt) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "só versão publicada pode ser liberada",
    );
  }
  const pricing = (version.snapshot as { pricing?: { stage?: unknown } } | null)
    ?.pricing;
  if (pricing && pricing.stage === "approved" && !input.confirmCommercial) {
    throw new SaasCatalogError(
      "RELEASE_INVALID",
      "versão com preço comercial exige confirmação explícita",
    );
  }
  if (input.effectiveFrom && Number.isNaN(input.effectiveFrom.getTime())) {
    throw new SaasCatalogError("RELEASE_INVALID", "vigência inválida");
  }
  return tx.saasOfferRelease.create({
    data: {
      productId,
      offerVersionId: input.offerVersionId,
      channel: input.channel ?? SIGNUP_RELEASE_CHANNEL,
      status: "released",
      actorUserId: input.actorUserId,
      reason,
      effectiveFrom: input.effectiveFrom ?? null,
    },
    select: { id: true, seq: true },
  });
}

/** Tira a liberação atual: o cadastro fica indisponível até nova liberação. */
export async function withdrawSignupRelease(
  tx: Prisma.TransactionClient,
  input: {
    productKey: SaasProductKey;
    actorUserId: string;
    reason: string;
    channel?: ReleaseChannel;
  },
): Promise<{ id: string; seq: number }> {
  await assertAuthorizedActor(tx, input.actorUserId);
  const reason = assertReason(input.reason);
  const productId = await productIdOf(tx, input.productKey);
  const channel = input.channel ?? SIGNUP_RELEASE_CHANNEL;
  const current = await currentRelease(tx, input.productKey, channel);
  if (!current) {
    throw new SaasCatalogError("NOT_FOUND", "não há versão liberada");
  }
  return tx.saasOfferRelease.create({
    data: {
      productId,
      offerVersionId: current.offerVersionId,
      channel,
      status: "withdrawn",
      actorUserId: input.actorUserId,
      reason,
    },
    select: { id: true, seq: true },
  });
}

/**
 * Versão que o cadastro Free entrega hoje, ou null. Lê só a última linha do
 * canal; versão publicada mais recente não conta.
 */
export function currentSignupRelease(
  db: Db,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<SignupRelease | null> {
  return currentRelease(db, productKey, SIGNUP_RELEASE_CHANNEL, now);
}

/** Alvo de migração liberado hoje (destino das transições), ou null. */
export function currentMigrationTarget(
  db: Db,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<SignupRelease | null> {
  return currentRelease(db, productKey, MIGRATION_TARGET_CHANNEL, now);
}

export async function currentRelease(
  db: Db,
  productKey: SaasProductKey,
  channel: ReleaseChannel,
  now: Date = new Date(),
): Promise<SignupRelease | null> {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) return null;
  const last = await db.saasOfferRelease.findFirst({
    where: {
      productId: product.id,
      channel,
      // Liberação agendada só conta a partir da vigência (Feature-022.2).
      OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }],
    },
    orderBy: { seq: "desc" },
    select: {
      status: true,
      offerVersionId: true,
      createdAt: true,
      effectiveFrom: true,
      actorUserId: true,
      seq: true,
      offerVersion: { select: { limitsApproved: true, publishedAt: true } },
    },
  });
  if (!last || last.status !== "released") return null;
  if (!last.offerVersion.limitsApproved || !last.offerVersion.publishedAt) {
    return null;
  }
  return {
    offerVersionId: last.offerVersionId,
    releasedAt: last.createdAt,
    effectiveFrom: last.effectiveFrom,
    actorUserId: last.actorUserId,
    seq: last.seq,
  };
}
