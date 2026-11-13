/**
 * Carteira de IA por organização (Feature-027.2): saldo pré-pago em centavos.
 *
 * - Só muda por lançamento no razão (`SaasAiLedgerEntry`), em transação, com
 *   a linha da carteira travada (`FOR UPDATE`): dois débitos simultâneos nunca
 *   leem o mesmo saldo.
 * - Idempotente pela chave: repetir o lançamento devolve o já gravado; a mesma
 *   chave com outro valor/organização é recusada.
 * - Saldo nunca negativo: recusa aqui e restrição no banco.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";

export type AiLedgerKind = "credit_purchase" | "debit_usage" | "adjustment";

export class AiWalletError extends Error {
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
    this.name = "AiWalletError";
  }
}

export interface AiLedgerInput {
  organizationId: string;
  kind: AiLedgerKind;
  /** Positivo = crédito; negativo = débito. Nunca zero. */
  amountCents: number;
  idempotencyKey: string;
  reason?: string | null;
  actorUserId?: string | null;
  meta?: Prisma.InputJsonValue;
}

export interface AiLedgerResult {
  created: boolean;
  entryId: string;
  balanceCents: number;
}

function assertAmount(input: AiLedgerInput) {
  const { kind, amountCents } = input;
  const ok =
    Number.isSafeInteger(amountCents) &&
    amountCents !== 0 &&
    Math.abs(amountCents) <= 100_000_000 &&
    (kind !== "credit_purchase" || amountCents > 0) &&
    (kind !== "debit_usage" || amountCents < 0);
  if (!ok) {
    throw new AiWalletError(
      "INVALID_AMOUNT",
      "valor do lançamento inválido",
      400,
    );
  }
  if (!/^[A-Za-z0-9:_-]{8,120}$/.test(input.idempotencyKey)) {
    throw new AiWalletError(
      "INVALID_AMOUNT",
      "chave do lançamento inválida",
      400,
    );
  }
}

/**
 * Lançamento dentro de uma transação já aberta (a baixa da recarga credita na
 * mesma transação que marca o pedido como pago). Valida, trava a carteira e
 * grava; repetir a chave devolve o já gravado.
 */
export async function applyAiLedgerEntryInTx(
  tx: Prisma.TransactionClient,
  input: AiLedgerInput,
): Promise<AiLedgerResult> {
  assertAmount(input);
  const replay = await tx.saasAiLedgerEntry.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (replay) {
    if (
      replay.organizationId !== input.organizationId ||
      replay.amountCents !== input.amountCents ||
      replay.kind !== input.kind
    ) {
      throw new AiWalletError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada para outro lançamento",
        409,
      );
    }
    const wallet = await tx.saasAiWallet.findUniqueOrThrow({
      where: { organizationId: input.organizationId },
    });
    return {
      created: false,
      entryId: replay.id,
      balanceCents: wallet.balanceCents,
    };
  }

  const org = await tx.saasOrganization.findUnique({
    where: { id: input.organizationId },
    select: { id: true },
  });
  if (!org) {
    throw new AiWalletError(
      "ORGANIZATION_NOT_FOUND",
      "organização não encontrada",
      404,
    );
  }
  await tx.saasAiWallet.upsert({
    where: { organizationId: input.organizationId },
    update: {},
    create: { organizationId: input.organizationId },
  });
  const [locked] = await tx.$queryRaw<{ balanceCents: number }[]>`
      SELECT "balanceCents" FROM "SaasAiWallet"
      WHERE "organizationId" = ${input.organizationId}
      FOR UPDATE`;
  const next = (locked?.balanceCents ?? 0) + input.amountCents;
  if (next < 0) {
    throw new AiWalletError(
      "INSUFFICIENT_BALANCE",
      "saldo de IA insuficiente",
      402,
    );
  }
  await tx.saasAiWallet.update({
    where: { organizationId: input.organizationId },
    data: { balanceCents: next },
  });
  const entry = await tx.saasAiLedgerEntry.create({
    data: {
      organizationId: input.organizationId,
      kind: input.kind,
      amountCents: input.amountCents,
      balanceAfterCents: next,
      idempotencyKey: input.idempotencyKey,
      reason: input.reason ?? null,
      actorUserId: input.actorUserId ?? null,
      meta: input.meta ?? {},
    },
    select: { id: true },
  });
  return { created: true, entryId: entry.id, balanceCents: next };
}

/** Lança na carteira (cria a carteira na primeira vez). */
export async function applyAiLedgerEntry(
  input: AiLedgerInput,
): Promise<AiLedgerResult> {
  assertAmount(input);
  try {
    return await saasTransaction(prisma, (tx) =>
      applyAiLedgerEntryInTx(tx, input),
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Corrida com a mesma chave: a outra gravou primeiro; devolve a dela.
      const winner = await prisma.saasAiLedgerEntry.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (
        winner &&
        winner.organizationId === input.organizationId &&
        winner.amountCents === input.amountCents &&
        winner.kind === input.kind
      ) {
        const wallet = await prisma.saasAiWallet.findUniqueOrThrow({
          where: { organizationId: input.organizationId },
        });
        return {
          created: false,
          entryId: winner.id,
          balanceCents: wallet.balanceCents,
        };
      }
      throw new AiWalletError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada para outro lançamento",
        409,
      );
    }
    throw error;
  }
}

export interface AiWalletView {
  balanceCents: number;
  entries: {
    id: string;
    kind: AiLedgerKind;
    amountCents: number;
    balanceAfterCents: number;
    reason: string | null;
    createdAt: string;
  }[];
}

/** Saldo e últimos lançamentos (sem chave nem metadado interno). */
export async function getAiWallet(
  organizationId: string,
): Promise<AiWalletView> {
  const wallet = await prisma.saasAiWallet.findUnique({
    where: { organizationId },
    include: { entries: { orderBy: { createdAt: "desc" }, take: 20 } },
  });
  return {
    balanceCents: wallet?.balanceCents ?? 0,
    entries: (wallet?.entries ?? []).map((e) => ({
      id: e.id,
      kind: e.kind as AiLedgerKind,
      amountCents: e.amountCents,
      balanceAfterCents: e.balanceAfterCents,
      reason: e.reason,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}
