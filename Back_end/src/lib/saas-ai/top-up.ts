/**
 * Recarga do saldo de IA (Feature-027.3).
 *
 * Reaproveita o pedido de cobrança única da 029.4 (`SaasServiceOrder`,
 * checkout avulso Pix/cartão, webhook e conciliação) com a chave reservada
 * `ai_credit` e valor escolhido pelo titular (mínimo R$ 10). A baixa do
 * pagamento credita a carteira na mesma transação
 * (`settleSaasServiceOrderFromApprovedPayment`). O saldo não expira.
 *
 * - Só o titular com 2FA pede recarga; só se o plano tem modelo de IA ativo.
 * - Idempotente pela chave; um pedido de recarga aberto por organização+produto
 *   (índice parcial). Pedir outro valor cancela o aberto; se um Pix do pedido
 *   cancelado ainda for pago, a baixa credita mesmo assim (dinheiro recebido).
 */
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { AI_CREDIT_SERVICE_KEY } from "@backend/lib/saas-catalog/types";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { HolderError, resolveHolder } from "@backend/lib/saas-billing/holder";
import { SaasBillingError } from "@backend/lib/saas-billing/types";
import { idempotencyKeySchema } from "@backend/lib/saas-billing/validation";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { aiTermsAccepted } from "./terms";
import { AI_TERMS_VERSION } from "./terms-text";
import { getAiWallet, type AiWalletView } from "./wallet";

export const AI_TOP_UP_MIN_CENTS = 1_000;
export const AI_TOP_UP_MAX_CENTS = 500_000;

export const aiTopUpRequestSchema = z
  .object({
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    amountCents: z
      .number()
      .int()
      .min(AI_TOP_UP_MIN_CENTS)
      .max(AI_TOP_UP_MAX_CENTS),
  })
  .strict();

export function aiTopUpLabel(amountCents: number): string {
  const brl = (amountCents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  return `Recarga de IA ${brl}`;
}

export interface AiTopUpOrderView {
  id: string;
  amountCents: number;
  status: "open" | "paid" | "cancelled";
}

/** Há modelo de IA ativo para este plano? Sem modelo, recarga não faz sentido. */
async function aiAvailableFor(packageCode: string): Promise<boolean> {
  const count = await prisma.saasAiModel.count({
    where: { active: true, packages: { has: packageCode } },
  });
  return count > 0;
}

export async function createAiTopUpOrder(
  userId: string,
  input: { body: unknown; idempotencyKey: unknown },
  context: { now: Date },
): Promise<{ created: boolean; order: AiTopUpOrderView }> {
  const body = aiTopUpRequestSchema.parse(input.body);
  const requestKey = idempotencyKeySchema.parse(input.idempotencyKey);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  const rl = await consumeSharedRateLimit(
    `saas-ai-top-up:${userId}`,
    10,
    60_000,
  );
  if (!rl.ok) {
    throw new HolderError(
      "RATE_LIMITED",
      "Muitas tentativas. Tente novamente mais tarde.",
    );
  }

  const idempotencyKey = `${holder.organizationId}:${requestKey}`;
  const toView = (row: {
    id: string;
    amountCents: number;
    status: "open" | "paid" | "cancelled";
  }): AiTopUpOrderView => ({
    id: row.id,
    amountCents: row.amountCents,
    status: row.status,
  });

  const replay = await prisma.saasServiceOrder.findUnique({
    where: { idempotencyKey },
  });
  if (replay) {
    if (
      replay.serviceKey !== AI_CREDIT_SERVICE_KEY ||
      replay.amountCents !== body.amountCents
    ) {
      throw new SaasBillingError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada para outro pedido",
      );
    }
    return { created: false, order: toView(replay) };
  }

  const binding = await prisma.saasOrganizationProduct.findFirst({
    where: {
      organizationId: holder.organizationId,
      product: { key: body.productKey },
    },
    select: { productId: true, offerVersionId: true },
  });
  if (!binding) {
    throw new SaasBillingError("NOT_BOUND", "produto não vinculado");
  }
  const rights = await loadEffectiveRights(
    prisma,
    holder.scope,
    body.productKey,
    { now: context.now },
  );
  if (!(await aiAvailableFor(rights.packageCode))) {
    throw new SaasBillingError(
      "SERVICE_NOT_AVAILABLE",
      "a IA não está disponível no seu plano",
    );
  }

  const openWhere = {
    organizationId: holder.organizationId,
    productId: binding.productId,
    serviceKey: AI_CREDIT_SERVICE_KEY,
    status: "open" as const,
  };
  const open = await prisma.saasServiceOrder.findFirst({ where: openWhere });
  if (open && open.amountCents === body.amountCents) {
    return { created: false, order: toView(open) };
  }

  try {
    const row = await saasTransaction(prisma, async (tx) => {
      if (open) {
        // Outro valor: o pedido aberto sai de cena (se o Pix dele ainda for
        // pago, a baixa credita mesmo assim).
        await tx.saasServiceOrder.updateMany({
          where: { id: open.id, status: "open" },
          data: { status: "cancelled", cancelledAt: context.now },
        });
      }
      const created = await tx.saasServiceOrder.create({
        data: {
          organizationId: holder.organizationId,
          productId: binding.productId,
          offerVersionId: binding.offerVersionId,
          serviceKey: AI_CREDIT_SERVICE_KEY,
          label: aiTopUpLabel(body.amountCents),
          amountCents: body.amountCents,
          requestedByUserId: holder.userId,
          idempotencyKey,
        },
      });
      await tx.saasBillingEvent.create({
        data: {
          source: "customer",
          dedupKey: `service-order:${created.id}:created`,
          type: "service_order_created",
          actorUserId: holder.userId,
          safeFields: {
            orderId: created.id,
            serviceKey: created.serviceKey,
            amountCents: created.amountCents,
          },
        },
      });
      return created;
    });
    return { created: true, order: toView(row) };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Corrida: a outra requisição criou o pedido aberto (ou a mesma chave).
      const winner = await prisma.saasServiceOrder.findFirst({
        where: { OR: [{ idempotencyKey }, openWhere] },
      });
      if (winner) return { created: false, order: toView(winner) };
    }
    throw error;
  }
}

export interface AiTopUpView {
  available: boolean;
  minCents: number;
  maxCents: number;
  wallet: AiWalletView;
  /** Aceite dos termos de IA na versão vigente (sem ele, a IA não roda). */
  terms: { version: string; accepted: boolean };
}

/** Saldo e se a recarga está disponível no plano (área do titular). */
export async function getAiTopUpView(
  userId: string,
  productKey: "leadforge_flow" | "erp_juridico",
  context: { now: Date },
): Promise<AiTopUpView> {
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const rights = await loadEffectiveRights(prisma, holder.scope, productKey, {
    now: context.now,
  }).catch(() => null);
  return {
    available: rights ? await aiAvailableFor(rights.packageCode) : false,
    minCents: AI_TOP_UP_MIN_CENTS,
    maxCents: AI_TOP_UP_MAX_CENTS,
    wallet: await getAiWallet(holder.organizationId),
    terms: {
      version: AI_TERMS_VERSION,
      accepted: await aiTermsAccepted(holder.organizationId),
    },
  };
}
