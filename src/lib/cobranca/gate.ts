/**
 * Portão de cobrança: nenhuma cobrança de um contrato pode ser criada, emitida
 * ou paga antes de o contrato estar ASSINADO (regra travada em 2026-07-28).
 *
 * Mora aqui, no backend, e não na interface: os pontos que criam ou executam
 * cobrança são independentes entre si — painel, cron de cobranças, link
 * público de pagamento e o próprio gateway — e um link de pagamento que vaze
 * continua funcionando mesmo com a tela escondendo o botão. Todos passam por
 * `assertInvoiceBillable`.
 *
 * Fora do escopo do portão: faturas sem `contractId`. É o caso da proposta
 * AVULSA (serviço sem recorrência), que por decisão de 2026-07-23 não gera
 * contrato e é cobrada em 24h a partir do aceite — esse fluxo segue como está.
 */

import { prisma } from "@/lib/prisma";
import { BadRequestError } from "@/lib/api";
import {
  canBillContract,
  contractBillingBlockReason,
} from "@/lib/contratos/status";

export { canBillContract, contractBillingBlockReason };

export interface BillingGateResult {
  allowed: boolean;
  /** `null` quando liberado; motivo legível quando bloqueado. */
  reason: string | null;
  contractId: string | null;
}

/**
 * Avalia se a cobrança vinculada a `contractId` pode andar. Fatura sem
 * contrato é sempre liberada (ver nota sobre avulso no topo do arquivo).
 */
export async function checkContractBillingGate(
  contractId: string | null | undefined,
): Promise<BillingGateResult> {
  if (!contractId) return { allowed: true, reason: null, contractId: null };

  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    select: { id: true, status: true, deletedAt: true },
  });
  if (!contract || contract.deletedAt) {
    return {
      allowed: false,
      reason: "O contrato desta cobrança não existe mais.",
      contractId,
    };
  }
  return {
    allowed: canBillContract(contract.status),
    reason: contractBillingBlockReason(contract.status),
    contractId,
  };
}

/** Igual a `checkContractBillingGate`, mas lança quando bloqueado. */
export async function assertContractBillable(
  contractId: string | null | undefined,
): Promise<void> {
  const gate = await checkContractBillingGate(contractId);
  if (!gate.allowed) {
    throw new BadRequestError(
      `${gate.reason ?? "Cobrança bloqueada."} A cobrança só é liberada após a assinatura.`,
    );
  }
}

/**
 * Portão aplicado a uma fatura já existente — usado por quem emite/envia/cobra
 * (painel, cron, link público de pagamento). Fatura inexistente não é decisão
 * deste módulo: quem chama trata o 404.
 */
export async function assertInvoiceBillable(invoiceId: string): Promise<void> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { contractId: true },
  });
  if (!invoice) return;
  await assertContractBillable(invoice.contractId);
}

/**
 * Portão aplicado à `reference` do checkout público ("invoice:<id>"). Formato
 * desconhecido ou referência solta não é bloqueado aqui — este módulo só sabe
 * responder sobre cobrança de contrato; o resto (planos, projetos avulsos)
 * segue o caminho normal.
 */
export async function checkPaymentReferenceGate(
  reference: string | null | undefined,
): Promise<BillingGateResult> {
  if (!reference?.startsWith("invoice:")) {
    return { allowed: true, reason: null, contractId: null };
  }
  const invoiceId = reference.slice("invoice:".length);
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { contractId: true, status: true },
  });
  if (!invoice) return { allowed: true, reason: null, contractId: null };
  if (invoice.status === "CANCELLED") {
    return {
      allowed: false,
      reason: "Esta cobrança foi cancelada.",
      contractId: invoice.contractId,
    };
  }
  return checkContractBillingGate(invoice.contractId);
}

/**
 * Estados de cobrança do fluxo comercial. Derivados da fatura em vez de
 * gravados: NAO_GERADA é a ausência de fatura e EMITIDA é "já saiu pro
 * cliente" (`chargeSentAt`), nenhum dos dois cabe no enum de status do banco.
 */
export type EstadoCobranca =
  | "NAO_GERADA"
  | "PENDENTE"
  | "EMITIDA"
  | "PAGA"
  | "CANCELADA"
  | "ERRO";

export interface CobrancaStateInput {
  status: "PENDING" | "PAID" | "CANCELLED";
  chargeSentAt: Date | string | null;
  chargeError: string | null;
}

/** Estado de cobrança de uma fatura; `null`/ausente = nunca gerada. */
export function estadoCobranca(
  invoice: CobrancaStateInput | null | undefined,
): EstadoCobranca {
  if (!invoice) return "NAO_GERADA";
  if (invoice.status === "PAID") return "PAGA";
  if (invoice.status === "CANCELLED") return "CANCELADA";
  if (invoice.chargeError) return "ERRO";
  return invoice.chargeSentAt ? "EMITIDA" : "PENDENTE";
}
