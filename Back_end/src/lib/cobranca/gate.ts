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
 * contrato e é cobrada já no aceite (cobrança inicial, vence em 3 dias; FIX.12).
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import {
  canBillContract,
  contractBillingBlockReason,
} from "@backend/lib/contratos/status";
import { commercialTermsV2Schema } from "@backend/lib/propostas/commercial-terms";
import { resolveRecurringAmountCents } from "@backend/lib/propostas/initial-charge";
import { loadAcceptedBillingSnapshot } from "@backend/lib/propostas/initial-charge-invoice";
import type { ProposalItem } from "@backend/lib/propostas/types";
import {
  allowedMethodsForCharge,
  type ProposalPaymentMethod,
} from "@backend/lib/propostas/payment-methods";

export { canBillContract, contractBillingBlockReason };

export interface BillingGateResult {
  allowed: boolean;
  /** `null` quando liberado; motivo legível quando bloqueado. */
  reason: string | null;
  contractId: string | null;
}

export interface InvoiceCheckoutResolution {
  recognized: boolean;
  allowed: boolean;
  reason: string | null;
  invoice: {
    id: string;
    tenantId: string;
    space: string;
    amount: number;
    description: string;
    currency: "BRL";
  } | null;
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

/** Recebimento parcial já registrado (`paidAmount` > 0) numa fatura PENDING. */
export function hasPartialPayment(
  paidAmount: { toString(): string } | number | null | undefined,
): boolean {
  if (paidAmount == null) return false;
  const value = Number(paidAmount.toString());
  return Number.isFinite(value) && value > 0;
}

/**
 * Resolve o contexto financeiro de uma Invoice no checkout público. O token do
 * link é a credencial pública; nenhum campo financeiro enviado pelo navegador
 * participa do resultado.
 */
export async function resolveInvoiceCheckout(
  reference: string | null | undefined,
  chargeToken: string | null | undefined,
): Promise<InvoiceCheckoutResolution> {
  if (!reference?.startsWith("invoice:")) {
    return { recognized: false, allowed: true, reason: null, invoice: null };
  }

  const invoiceId = reference.slice("invoice:".length);
  if (!invoiceId || !chargeToken) {
    return {
      recognized: true,
      allowed: false,
      reason: "Referência de cobrança inválida.",
      invoice: null,
    };
  }

  const invoice = await prisma.invoice.findFirst({
    where: {
      id: invoiceId,
      shareToken: chargeToken,
      tenantId: "leadforge",
      deletedAt: null,
    },
    select: {
      id: true,
      tenantId: true,
      space: true,
      amount: true,
      description: true,
      type: true,
      status: true,
      contractId: true,
      paidAmount: true,
    },
  });

  if (!invoice) {
    return {
      recognized: true,
      allowed: false,
      reason: "Referência de cobrança inválida.",
      invoice: null,
    };
  }
  if (invoice.type !== "RECEIVABLE") {
    return {
      recognized: true,
      allowed: false,
      reason: "Esta fatura não pode ser recebida.",
      invoice: null,
    };
  }
  if (invoice.status !== "PENDING") {
    return {
      recognized: true,
      allowed: false,
      reason:
        invoice.status === "PAID"
          ? "Esta cobrança já foi paga."
          : "Esta cobrança foi cancelada.",
      invoice: null,
    };
  }
  const amount = Number(invoice.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      recognized: true,
      allowed: false,
      reason: "Esta cobrança possui valor inválido.",
      invoice: null,
    };
  }
  // Link e baixa pelo gateway trabalham com o valor INTEGRAL da fatura. Com
  // recebimento parcial já registrado, cobrar o valor cheio faria o cliente
  // pagar de novo a parte já recebida.
  if (hasPartialPayment(invoice.paidAmount)) {
    return {
      recognized: true,
      allowed: false,
      reason:
        "Esta cobrança já tem um pagamento parcial registrado. Entre em contato com o financeiro para o saldo restante.",
      invoice: null,
    };
  }

  const contractGate = await checkContractBillingGate(invoice.contractId);
  if (!contractGate.allowed) {
    return {
      recognized: true,
      allowed: false,
      reason: contractGate.reason ?? "Cobrança indisponível.",
      invoice: null,
    };
  }

  return {
    recognized: true,
    allowed: true,
    reason: null,
    invoice: {
      id: invoice.id,
      tenantId: invoice.tenantId,
      space: invoice.space,
      amount,
      description: invoice.description,
      currency: "BRL",
    },
  };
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

/**
 * Métodos de pagamento que UMA fatura aceita. `null` = sem restrição (fatura
 * sem proposta). Para fatura de proposta: os métodos habilitados no snapshot
 * comercial; e, quando é a cobrança inicial/saldo emitida COM desconto Pix
 * (cliente escolheu Pix no aceite), só o Pix — o desconto vale somente para
 * Pix (D6). O servidor é a autoridade: o checkout só esconde o que ele recusa.
 */
export async function resolveInvoiceAllowedMethods(
  invoiceId: string,
): Promise<ProposalPaymentMethod[] | null> {
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      tenantId: true,
      space: true,
      proposalId: true,
      isInitialCharge: true,
      lineType: true,
      recurring: true,
      amount: true,
    },
  });
  if (!inv?.proposalId) return null;
  const proposal = await prisma.proposal.findFirst({
    where: { id: inv.proposalId, tenantId: inv.tenantId, space: inv.space },
    select: {
      id: true,
      tenantId: true,
      acceptedVersion: true,
      items: true,
      discount: true,
      paymentMethod: true,
      commercialTermsSnapshot: true,
      setupInstallmentCount: true,
      setupInstallmentCadenceMonths: true,
    },
  });
  if (!proposal) return null;
  const terms =
    proposal.commercialTermsSnapshot == null
      ? null
      : (commercialTermsV2Schema.safeParse(proposal.commercialTermsSnapshot)
          .data ?? null);

  // O desconto Pix está EMBUTIDO no valor desta fatura? Setup/entrada/parcelas
  // (não recorrentes) nascem com o desconto quando o Pix foi o escolhido no
  // aceite. Na mensalidade só a 1ª ocorrência (semente) é descontada, e só
  // quando o valor dela ficou abaixo do cheio; as demais ocorrências, nunca.
  let discountEmbedded = false;
  if (inv.lineType === "SETUP" && !inv.recurring) {
    discountEmbedded = proposal.paymentMethod === "pix";
  } else if (inv.lineType === "RECURRING_FEE" && inv.isInitialCharge) {
    const snapshot = await loadAcceptedBillingSnapshot({
      id: proposal.id,
      tenantId: proposal.tenantId,
      acceptedVersion: proposal.acceptedVersion,
      items: Array.isArray(proposal.items)
        ? (proposal.items as unknown as ProposalItem[])
        : [],
      discount: proposal.discount == null ? null : Number(proposal.discount),
      commercialTermsSnapshot: terms,
      setupInstallmentCount: proposal.setupInstallmentCount,
      setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
    });
    const fullCents = resolveRecurringAmountCents(snapshot, null);
    discountEmbedded = Math.round(Number(inv.amount) * 100) < fullCents;
  }
  return allowedMethodsForCharge(
    terms,
    discountEmbedded ? proposal.paymentMethod : null,
  );
}
