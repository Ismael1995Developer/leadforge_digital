/**
 * Guard de inadimplência do cliente. Fica isolado num arquivo próprio (só
 * depende de prisma + api) pra ser importável tanto pelo Financeiro quanto por
 * Propostas/Contratos/Cobrança sem criar dependência circular entre eles.
 *
 * `billingBlocked` é setado pelo ciclo de cobrança (`lib/cobranca`) quando uma
 * fatura passa de 15 dias vencida, ou manualmente no painel. Enquanto ligado,
 * o time não pode criar novas propostas/contratos/faturas a receber pra esse
 * cliente (e as cobranças recorrentes dele ficam pausadas).
 */

import { prisma } from "@/lib/prisma";
import { ForbiddenError } from "@/lib/api";

export async function isClientBlocked(
  clientId: string | null | undefined,
): Promise<boolean> {
  if (!clientId) return false;
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { billingBlocked: true },
  });
  return Boolean(c?.billingBlocked);
}

/** Lança 403 se o cliente estiver bloqueado por inadimplência. No-op se
 *  `clientId` for nulo (lançamento/proposta sem cliente vinculado). */
export async function assertClientNotBlocked(
  clientId: string | null | undefined,
): Promise<void> {
  if (await isClientBlocked(clientId)) {
    throw new ForbiddenError(
      "Cliente bloqueado por inadimplência. Regularize as faturas em atraso antes de criar novos lançamentos.",
    );
  }
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Reavalia o bloqueio de um cliente e o DESBLOQUEIA se ele não tiver mais
 * nenhuma fatura a receber vencida e pendente. Chamada sempre que uma fatura
 * dele deixa de estar vencida — pagamento aprovado (webhook), baixa manual
 * ("Pago") ou adiamento ("Adiar"). No-op se o cliente não estiver bloqueado.
 */
export async function reevaluateClientBillingBlock(
  clientId: string | null | undefined,
): Promise<void> {
  if (!clientId) return;
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { billingBlocked: true },
  });
  if (!client?.billingBlocked) return;
  const stillOverdue = await prisma.invoice.count({
    where: {
      clientId,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      dueDate: { lt: startOfToday() },
    },
  });
  if (stillOverdue === 0) {
    await prisma.client.update({
      where: { id: clientId },
      data: { billingBlocked: false, billingBlockedAt: null },
    });
  }
}
