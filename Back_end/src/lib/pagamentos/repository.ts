/**
 * Persistência de pagamentos (model Payment). Isolado do gateway (mercadopago.ts)
 * de propósito: pra portar só a parte de gateway pra um projeto sem banco, basta
 * NÃO copiar este arquivo. Aqui não há dependência de sessão — o checkout é
 * público; o espaço/origem vem no input.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { CreatePaymentInput, PaymentResult } from "./types";

const TENANT_ID = "leadforge";

/** Grava um Payment novo a partir do input + resultado do gateway. */
export async function recordPayment(
  input: CreatePaymentInput,
  result: PaymentResult,
): Promise<{ id: string }> {
  if (!result.externalId) {
    throw new Error("Gateway retornou pagamento sem identificador.");
  }
  const data = {
    tenantId: input.tenantId ?? TENANT_ID,
    space: input.space ?? null,
    provider: "mercadopago",
    externalId: result.externalId,
    status: result.status,
    statusDetail: result.statusDetail ?? null,
    amount: input.amount,
    currency: input.currency ?? "BRL",
    description: input.description,
    method: result.method ?? input.paymentMethodId ?? null,
    payerEmail: input.payerEmail ?? null,
    reference: input.reference ?? null,
    metadata: (input.metadata as Prisma.InputJsonValue) ?? undefined,
    rawPayload: (result.raw as Prisma.InputJsonValue) ?? undefined,
  } satisfies Prisma.PaymentCreateInput;
  const row = await prisma.payment.upsert({
    where: { externalId: result.externalId },
    update: {},
    create: data,
    select: { id: true },
  });
  return row;
}

/**
 * Atualiza o status de um Payment pelo id do provedor (usado pelo webhook).
 * Retorna `{ id, reference, status }` do Payment atualizado (ou null se não
 * existir) — o webhook usa a `reference` pra dar baixa na fatura vinculada.
 */
export async function updatePaymentByExternalId(
  externalId: string,
  result: PaymentResult,
) {
  await prisma.payment.updateMany({
    where: { externalId, provider: "mercadopago" },
    data: {
      status: result.status,
      statusDetail: result.statusDetail ?? null,
      method: result.method ?? undefined,
      rawPayload: (result.raw as Prisma.InputJsonValue) ?? undefined,
    },
  });
  const row = await prisma.payment.findFirst({
    where: { externalId, provider: "mercadopago" },
    select: {
      id: true,
      tenantId: true,
      space: true,
      provider: true,
      externalId: true,
      reference: true,
      status: true,
      amount: true,
      currency: true,
      method: true,
    },
  });
  return row ? { ...row, amount: Number(row.amount) } : null;
}

/** Busca um pagamento pelo id interno (pro checkout consultar o status). */
export async function getPaymentById(id: string) {
  const p = await prisma.payment.findFirst({
    where: { id, tenantId: TENANT_ID },
    select: {
      id: true,
      externalId: true,
      status: true,
      statusDetail: true,
      amount: true,
      tenantId: true,
      space: true,
      provider: true,
      currency: true,
      reference: true,
      method: true,
      description: true,
      createdAt: true,
    },
  });
  if (!p) return null;
  return {
    ...p,
    amount: Number(p.amount),
    createdAt: p.createdAt.toISOString(),
  };
}
