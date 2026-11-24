/**
 * Carteira de crédito de plano por organização e produto (Feature-038.2).
 * Mesmo padrão de `saas-ai/wallet.ts`, em tabelas próprias (crédito de IA é
 * outro dinheiro):
 *
 * - só muda por lançamento no razão, em transação, com a carteira travada
 *   (`FOR UPDATE`): dois lançamentos simultâneos nunca leem o mesmo saldo;
 * - idempotente pela chave: repetir devolve o já gravado; a mesma chave com
 *   outro valor ou outra carteira é recusada;
 * - saldo nunca negativo: recusa aqui e restrição no banco.
 */

import type { Prisma } from "@prisma/client";

export type CreditLedgerKind =
  | "referral_reward"
  | "referral_reversal"
  | "charge_applied"
  | "charge_restored"
  | "adjustment"
  // Feature-056.2: fidelidade (prêmio +, reversão −, expiração −).
  | "loyalty_reward"
  | "loyalty_reversal"
  | "loyalty_expired";

const POSITIVE: readonly CreditLedgerKind[] = [
  "referral_reward",
  "charge_restored",
  "loyalty_reward",
];
const NEGATIVE: readonly CreditLedgerKind[] = [
  "referral_reversal",
  "charge_applied",
  "loyalty_reversal",
  "loyalty_expired",
];

export class CreditWalletError extends Error {
  constructor(
    readonly code:
      | "INSUFFICIENT_BALANCE"
      | "IDEMPOTENCY_CONFLICT"
      | "INVALID_AMOUNT"
      | "ORGANIZATION_NOT_FOUND",
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CreditWalletError";
  }
}

export interface CreditLedgerInput {
  organizationId: string;
  productKey: string;
  kind: CreditLedgerKind;
  /** Positivo = crédito; negativo = débito. Nunca zero. */
  amountCents: number;
  idempotencyKey: string;
  refType?: string | null;
  refId?: string | null;
  reason?: string | null;
  actorUserId?: string | null;
}

export interface CreditLedgerResult {
  created: boolean;
  entryId: string;
  balanceCents: number;
}

function assertInput(input: CreditLedgerInput) {
  const { kind, amountCents } = input;
  const ok =
    Number.isSafeInteger(amountCents) &&
    amountCents !== 0 &&
    Math.abs(amountCents) <= 100_000_000 &&
    (!POSITIVE.includes(kind) || amountCents > 0) &&
    (!NEGATIVE.includes(kind) || amountCents < 0);
  if (!ok) {
    throw new CreditWalletError(
      "INVALID_AMOUNT",
      "valor do lançamento inválido",
      400,
    );
  }
  if (!/^[A-Za-z0-9:_-]{8,120}$/.test(input.idempotencyKey)) {
    throw new CreditWalletError(
      "INVALID_AMOUNT",
      "chave do lançamento inválida",
      400,
    );
  }
}

/** Lançamento dentro de uma transação já aberta. */
export async function applyCreditEntryInTx(
  tx: Prisma.TransactionClient,
  input: CreditLedgerInput,
): Promise<CreditLedgerResult> {
  assertInput(input);
  const replay = await tx.saasCreditLedgerEntry.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { wallet: true },
  });
  if (replay) {
    if (
      replay.wallet.organizationId !== input.organizationId ||
      replay.wallet.productKey !== input.productKey ||
      replay.amountCents !== input.amountCents ||
      replay.kind !== input.kind
    ) {
      throw new CreditWalletError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada para outro lançamento",
        409,
      );
    }
    return {
      created: false,
      entryId: replay.id,
      balanceCents: replay.wallet.balanceCents,
    };
  }

  const org = await tx.saasOrganization.findUnique({
    where: { id: input.organizationId },
    select: { id: true },
  });
  if (!org) {
    throw new CreditWalletError(
      "ORGANIZATION_NOT_FOUND",
      "organização não encontrada",
      404,
    );
  }
  const wallet = await tx.saasCreditWallet.upsert({
    where: {
      organizationId_productKey: {
        organizationId: input.organizationId,
        productKey: input.productKey,
      },
    },
    update: {},
    create: {
      organizationId: input.organizationId,
      productKey: input.productKey,
    },
    select: { id: true },
  });
  const [locked] = await tx.$queryRaw<{ balanceCents: number }[]>`
      SELECT "balanceCents" FROM "SaasCreditWallet"
      WHERE "id" = ${wallet.id}
      FOR UPDATE`;
  const next = (locked?.balanceCents ?? 0) + input.amountCents;
  if (next < 0) {
    throw new CreditWalletError(
      "INSUFFICIENT_BALANCE",
      "saldo de crédito insuficiente",
      402,
    );
  }
  await tx.saasCreditWallet.update({
    where: { id: wallet.id },
    data: { balanceCents: next },
  });
  const entry = await tx.saasCreditLedgerEntry.create({
    data: {
      walletId: wallet.id,
      kind: input.kind,
      amountCents: input.amountCents,
      balanceAfterCents: next,
      idempotencyKey: input.idempotencyKey,
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      reason: input.reason ?? null,
      actorUserId: input.actorUserId ?? null,
    },
    select: { id: true },
  });
  return { created: true, entryId: entry.id, balanceCents: next };
}

/** Saldo atual (0 quando a carteira ainda não existe). */
export async function getCreditBalance(
  db: Prisma.TransactionClient | import("@prisma/client").PrismaClient,
  organizationId: string,
  productKey: string,
): Promise<number> {
  const wallet = await db.saasCreditWallet.findUnique({
    where: { organizationId_productKey: { organizationId, productKey } },
    select: { balanceCents: true },
  });
  return wallet?.balanceCents ?? 0;
}
