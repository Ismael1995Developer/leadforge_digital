/**
 * Primeira compra (Feature-036, decisão do dono): o 2FA sai do caminho da
 * PRIMEIRA assinatura para o cliente não ser desviado para /conta/seguranca no
 * meio do pagamento. Depois que a organização já pagou alguma vez, tudo o que
 * mexe em dinheiro volta a exigir 2FA (troca de forma de pagamento, nova
 * assinatura). Estorno, mudança de plano/extras, IA, serviços e qualquer ação
 * do Master continuam exigindo 2FA sempre — não passam por aqui.
 */

import type { PrismaClient } from "@prisma/client";
import { HolderError } from "./holder";
import { PAID_STATUSES } from "./state-machine";

/** Nenhuma assinatura paga/estornada do produto e nenhuma cobrança paga. */
export async function isFirstPurchase(
  db: Pick<PrismaClient, "saasSubscription" | "saasCharge">,
  organizationId: string,
  productKey: string,
): Promise<boolean> {
  const [paidSubscriptions, paidCharges] = await Promise.all([
    db.saasSubscription.count({
      where: {
        organizationId,
        product: { key: productKey },
        status: { in: [...PAID_STATUSES, "refunded"] },
      },
    }),
    db.saasCharge.count({
      where: {
        subscription: { organizationId },
        status: { in: ["paid", "refunded"] },
      },
    }),
  ]);
  return paidSubscriptions === 0 && paidCharges === 0;
}

/** 2FA obrigatório, exceto na primeira compra da organização. */
export async function assertTwoFactorUnlessFirstPurchase(
  db: Pick<PrismaClient, "saasSubscription" | "saasCharge" | "user">,
  input: { userId: string; organizationId: string; productKey: string },
): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: { twoFactorEnabled: true },
  });
  if (user?.twoFactorEnabled) return;
  if (await isFirstPurchase(db, input.organizationId, input.productKey)) {
    return;
  }
  throw new HolderError(
    "TWO_FACTOR_REQUIRED",
    "Ative a verificação em duas etapas para contratar.",
  );
}
