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

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import { startOfOperationDayUtc } from "@backend/lib/shared/dates";
import { getBusinessHours } from "@backend/lib/empresa/repository";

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

/**
 * O cliente tem os dados obrigatórios pra cobrança (documento válido +
 * WhatsApp + endereço completo)? O Mercado Pago recusa Pix/boleto sem isso
 * (ver lib/pagamentos) — usado pra travar a promoção automática do cliente
 * a "Ativo" quando ele aceita uma proposta (ver lib/propostas/repository.ts)
 * até o cadastro estar completo. Não lança — só retorna o veredito.
 */
export async function isClientBillingReady(
  clientId: string | null | undefined,
): Promise<boolean> {
  if (!clientId) return false;
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: {
      personType: true,
      cpfCnpj: true,
      whatsapp: true,
      zipCode: true,
      streetName: true,
      streetNumber: true,
      neighborhood: true,
      city: true,
      state: true,
    },
  });
  if (!c) return false;
  if (!c.personType || !c.cpfCnpj || !isValidCpfCnpj(c.cpfCnpj, c.personType)) {
    return false;
  }
  if (!c.whatsapp?.trim()) return false;
  if (
    !c.zipCode ||
    !c.streetName ||
    !c.streetNumber ||
    !c.neighborhood ||
    !c.city ||
    !c.state
  ) {
    return false;
  }
  return true;
}

/**
 * Reavalia o bloqueio de um cliente e o DESBLOQUEIA se ele não tiver mais
 * nenhuma fatura a receber vencida e pendente. Chamada sempre que uma fatura
 * dele deixa de estar vencida — pagamento aprovado (webhook), baixa manual
 * ("Pago") ou adiamento ("Adiar"). No-op se o cliente não estiver bloqueado.
 *
 * "Vencida" é contada no dia da OPERAÇÃO (`CompanyInfo.timezone`), não no do
 * servidor — a mesma referência do ciclo de vida (lib/ciclo-vida), que decide
 * suspender e reativar. `now` é injetável para testes e para o ciclo passar o
 * mesmo instante com que decidiu o estado.
 */
export async function reevaluateClientBillingBlock(
  clientId: string | null | undefined,
  opts: { now?: Date } = {},
): Promise<void> {
  if (!clientId) return;
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { billingBlocked: true },
  });
  if (!client?.billingBlocked) return;
  const { timezone } = await getBusinessHours();
  const stillOverdue = await prisma.invoice.count({
    where: {
      clientId,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      dueDate: {
        lt: startOfOperationDayUtc(opts.now ?? new Date(), timezone),
      },
    },
  });
  if (stillOverdue === 0) {
    await prisma.client.update({
      where: { id: clientId },
      data: { billingBlocked: false, billingBlockedAt: null },
    });
  }
}
