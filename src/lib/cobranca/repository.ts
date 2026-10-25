/**
 * Repositório do módulo Cobrança. Orquestra fatura↔pagamento↔cliente:
 * gera o link público de pagamento (/cobranca/[token]), envia por e-mail, dá
 * baixa na fatura quando o Mercado Pago confirma, e bloqueia o cliente quando
 * uma fatura passa de 15 dias vencida. Isolado do gateway (lib/pagamentos).
 */

import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { NotFoundError, BadRequestError } from "@/lib/api";
import {
  getSpace,
  isSpaceId,
  SPACE_IDS,
  type SpaceId,
} from "@/lib/spaces/config";
import { getCompanyInfo } from "@/lib/empresa/repository";
import { getSpaceLogo } from "@/lib/marca/repository";
import { getClientLogoForEmbedding } from "@/lib/marca/client-brand";
import { sendAutomaticEmail } from "@/lib/email/automatic-delivery";
import { resolveClientPrimaryEmail } from "@/lib/email/functional-recipients";
import { renderBillingChargeIssuedForDispatch } from "@/lib/email/templates/render-dispatch";
import { reevaluateClientBillingBlock } from "@/lib/clientes/blocking";
import { activateServicesForPaidProposal } from "@/lib/contratos/repository";
import { logCommercialEvent } from "@/lib/comercial/eventos";
import { logCritical, logWarn } from "@/lib/observability/logger";
import { getProposal } from "@/lib/propostas/repository";
import { hasAnyRecurringItem } from "@/lib/propostas/types";
import { advanceDealAfterInitialChargeSettled } from "@/lib/crm/repository";
import { mercadoPagoExternalReference } from "@/lib/pagamentos/mercadopago";
import type { PaymentResult } from "@/lib/pagamentos/types";
import {
  assertContractBillable,
  assertInvoiceBillable,
  checkContractBillingGate,
} from "./gate";
import type { CobrancaView, BillingCycleResult } from "./types";
import { startOfDay as startOfToday } from "@/lib/shared/dates";
import { notifyPaymentConfirmedAfterSettlement } from "@/lib/cobranca/payment-confirmed-email";

const TENANT_ID = "leadforge";

/** Bloqueia o cliente após a fatura passar deste nº de dias vencida.
 *  Vale para quem está fora do ciclo de vida SaaS (contratos da agência,
 *  Ultratech). O cliente do ciclo é bloqueado antes, ao ficar suspenso —
 *  prazos em `LIFECYCLE_POLICY` (lib/ciclo-vida/types.ts). */
export const BILLING_BLOCK_GRACE_DAYS = 15;
/** Dias antes do vencimento em que o link de cobrança já pode ser enviado. */
export const CHARGE_LEAD_DAYS = 3;

/** Espaços em que a cobrança sincronizada roda — LeadForge Digital
 *  (marketing) e Ultratech (solar).
 *
 *  Lê a chave EXPLÍCITA `runsSyncedBilling`. Antes era derivado de
 *  `showClients && showFinance`, duas flags de APRESENTAÇÃO: bastava exibir
 *  esses dois módulos num espaço para que ele passasse a enviar e-mail de
 *  cobrança a cliente real e a bloquear inadimplente, sem que ninguém
 *  tivesse decidido isso. Disponibilizar módulo não pode, sozinho, ligar
 *  efeito externo — a política financeira é declarada, não inferida. */
export const BILLING_SPACES: SpaceId[] = SPACE_IDS.filter(
  (s) => getSpace(s).runsSyncedBilling === true,
);

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function brDate(d: Date): string {
  return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

export function buildChargeLink(token: string): string {
  return `${baseUrl()}/cobranca/${token}`;
}

/** Cria o `shareToken` da fatura sob demanda (idempotente). */
export async function ensureInvoiceShareToken(
  invoiceId: string,
): Promise<string> {
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, shareToken: true },
  });
  if (!inv) throw new NotFoundError("Fatura não encontrada");
  if (inv.shareToken) return inv.shareToken;
  const token = randomUUID();
  await prisma.invoice.update({
    where: { id: invoiceId },
    data: { shareToken: token },
  });
  return token;
}

/** Leitura pública da fatura pelo token (o token é a única credencial). */
export async function getInvoiceByShareToken(
  token: string,
): Promise<CobrancaView | null> {
  const inv = await prisma.invoice.findFirst({
    where: { shareToken: token, tenantId: TENANT_ID, deletedAt: null },
    include: {
      client: {
        select: {
          companyName: true,
          email: true,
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
      },
    },
  });
  if (!inv) return null;
  const company = await getCompanyInfo();
  const brandName = isSpaceId(inv.space)
    ? getSpace(inv.space).name
    : "LeadForge";
  const cpfCnpjDigits = inv.client?.cpfCnpj?.replace(/\D/g, "") || null;
  return {
    invoice: {
      id: inv.id,
      description: inv.description,
      amount: Number(inv.amount),
      dueDate: inv.dueDate.toISOString(),
      status: inv.status,
      space: inv.space,
    },
    clientName: inv.client?.companyName ?? null,
    clientEmail: inv.client?.email ?? null,
    clientDocType:
      cpfCnpjDigits && inv.client?.personType
        ? inv.client.personType === "PJ"
          ? "CNPJ"
          : "CPF"
        : null,
    clientDocNumber: cpfCnpjDigits,
    // WhatsApp do cliente — sinal antifraude opcional pro checkout do
    // Mercado Pago (não coletado de novo, já existe no cadastro).
    clientPhone: inv.client?.whatsapp ?? null,
    // Endereço já cadastrado — alimenta o payerAddress (obrigatório pro
    // boleto; sinal antifraude via shipment.address no Pix/cartão). Só
    // devolve quando os campos essenciais existem (cliente pode ser antigo,
    // de antes do endereço virar obrigatório no cadastro).
    clientAddress:
      inv.client?.zipCode &&
      inv.client?.streetName &&
      inv.client?.streetNumber &&
      inv.client?.city &&
      inv.client?.state
        ? {
            zipCode: inv.client.zipCode,
            streetName: inv.client.streetName,
            streetNumber: inv.client.streetNumber,
            neighborhood: inv.client.neighborhood ?? undefined,
            city: inv.client.city,
            state: inv.client.state,
          }
        : null,
    company,
    brandName,
  };
}

/**
 * Envia o e-mail de cobrança com o link de pagamento pro cliente da fatura.
 * Garante o `shareToken`, envia via SMTP e grava `chargeSentAt`. Exige que a
 * fatura seja a receber, pendente e com cliente que tenha e-mail.
 */
export async function sendChargeEmail(
  invoiceId: string,
): Promise<{ link: string; sentTo: string }> {
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { client: { select: { companyName: true, email: true } } },
  });
  if (!inv) throw new NotFoundError("Fatura não encontrada");
  if (inv.type !== "RECEIVABLE") {
    throw new BadRequestError("Só faturas a receber podem ser cobradas");
  }
  if (inv.status !== "PENDING") {
    throw new BadRequestError("Esta fatura não está pendente");
  }
  // Sem assinatura, sem cobrança — vale mesmo se a fatura já existir (ex.:
  // contrato assinado e depois cancelado, ou fatura criada antes desta regra).
  await assertContractBillable(inv.contractId);

  // TO principal:
  // - com clientId → FINANCE funcional ?? Client.email (Etapa 12);
  // - sem clientId → mecanismo legado (e-mail da relação Invoice.client),
  //   sem inferir Client e sem destinatário funcional.
  let email: string | undefined;
  if (inv.clientId) {
    const primary = await resolveClientPrimaryEmail({
      tenantId: inv.tenantId,
      space: inv.space,
      clientId: inv.clientId,
      purpose: "FINANCE",
    });
    email = primary.email?.trim() || undefined;
  } else {
    email = inv.client?.email?.trim() || undefined;
  }
  if (!email) {
    throw new BadRequestError(
      inv.clientId
        ? "O cliente não tem e-mail cadastrado (nem destinatário financeiro) para receber a cobrança"
        : "O cliente não tem e-mail cadastrado para receber a cobrança",
    );
  }

  const token = await ensureInvoiceShareToken(invoiceId);
  const link = buildChargeLink(token);
  const brandName = isSpaceId(inv.space)
    ? getSpace(inv.space).name
    : "LeadForge";
  // Logo do Space em destaque + selo secundário do cliente ("em parceria
  // com") — os dois `null` graciosamente quando não houver, sem bloquear o
  // envio da cobrança.
  const [spaceLogo, clientLogo] = await Promise.all([
    getSpaceLogo(inv.space),
    inv.clientId
      ? getClientLogoForEmbedding(inv.clientId)
      : Promise.resolve(null),
  ]);
  const spaceLogoUrl = spaceLogo
    ? `${baseUrl()}/api/marca/${inv.space}/logo`
    : null;
  const clientLogoUrl = clientLogo
    ? `${baseUrl()}/api/public/clientes/${inv.clientId}/logo`
    : null;

  const charge = {
    brandName,
    spaceLogoUrl,
    clientName: inv.client?.companyName ?? null,
    clientLogoUrl,
    description: inv.description,
    amount: Number(inv.amount),
    dueDate: brDate(inv.dueDate),
    link,
  };

  const rendered = await renderBillingChargeIssuedForDispatch({
    tenantId: inv.tenantId,
    space: inv.space,
    charge,
  });

  const idempotencyKey = `billing.charge_issued:${invoiceId}`;
  const alreadyQueued = await prisma.emailDeliveryQueue.findUnique({
    where: {
      tenantId_space_idempotencyKey: {
        tenantId: inv.tenantId,
        space: inv.space,
        idempotencyKey,
      },
    },
    select: { id: true, status: true },
  });
  if (
    alreadyQueued &&
    (alreadyQueued.status === "WAITING" ||
      alreadyQueued.status === "PROCESSING")
  ) {
    return { link, sentTo: email };
  }
  if (alreadyQueued?.status === "SENT") {
    if (!inv.chargeSentAt) {
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { chargeSentAt: new Date(), chargeError: null },
      });
    }
    return { link, sentTo: email };
  }

  const outcome = await sendAutomaticEmail({
    eventKey: "billing.charge_issued",
    tenantId: inv.tenantId,
    space: inv.space,
    idempotencyKey,
    eventOccurredAt: new Date(),
    clientId: inv.clientId,
    to: email,
    subject: rendered.subject,
    html: rendered.html,
    recipientHint: inv.clientId
      ? {
          kind: "client_email",
          clientId: inv.clientId,
          financePreferred: true,
        }
      : { kind: "fixed", to: email },
    revalidateInvoiceId: invoiceId,
    sideEffects: [{ kind: "mark_invoice_charge_sent", invoiceId }],
  });

  if (outcome.kind === "FAILED") {
    const reason =
      outcome.error || "Não foi possível enviar o e-mail de cobrança.";
    await prisma.invoice
      .update({ where: { id: invoiceId }, data: { chargeError: reason } })
      .catch(() => undefined);
    await logCommercialEvent({
      space: inv.space,
      type: "billing.emission_failed",
      message: `Falha ao enviar a cobrança "${inv.description}".`,
      invoiceId,
      contractId: inv.contractId,
      proposalId: inv.proposalId,
    });
    throw new BadRequestError(reason);
  }

  if (outcome.kind === "QUEUED") {
    await prisma.invoice
      .update({ where: { id: invoiceId }, data: { chargeError: null } })
      .catch(() => undefined);
    await logCommercialEvent({
      space: inv.space,
      type: "billing.emitted",
      message: `Cobrança "${inv.description}" agendada para o horário comercial.`,
      invoiceId,
      contractId: inv.contractId,
      proposalId: inv.proposalId,
    });
    return { link, sentTo: email };
  }

  if (outcome.kind === "SKIPPED") {
    return { link, sentTo: email };
  }

  // SENT — sideEffect já seta chargeSentAt; reforça consistência.
  await prisma.invoice.update({
    where: { id: invoiceId },
    data: { chargeSentAt: new Date(), chargeError: null },
  });
  await logCommercialEvent({
    space: inv.space,
    type: "billing.emitted",
    message: `Cobrança "${inv.description}" enviada.`,
    invoiceId,
    contractId: inv.contractId,
    proposalId: inv.proposalId,
  });

  return { link, sentTo: email };
}

/** Retorna só o link (garante token) sem enviar e-mail — pro botão "Copiar
 *  link" (WhatsApp). Passa pelo mesmo portão do envio: copiar o link é emitir
 *  a cobrança por outro canal. */
export async function getOrCreateChargeLink(
  invoiceId: string,
): Promise<string> {
  await assertInvoiceBillable(invoiceId);
  const token = await ensureInvoiceShareToken(invoiceId);
  return buildChargeLink(token);
}

export interface InvoiceSettlementPayment {
  id: string;
  tenantId: string;
  space: string | null;
  provider: string;
  externalId: string | null;
  reference: string | null;
  status: string;
  amount: number;
  currency: string;
  method: string | null;
}

const moneyCents = (value: number): number | null =>
  Number.isFinite(value) ? Math.round(value * 100) : null;

async function logRejectedInvoiceSettlement(input: {
  reason: string;
  invoiceId?: string;
  payment: InvoiceSettlementPayment;
  providerResult: PaymentResult;
  expectedAmount?: number;
}): Promise<void> {
  await logCritical({
    scope: "pagamentos",
    action: "payment-settlement-validation",
    message: `Baixa automática de Invoice recusada: ${input.reason}.`,
    tenantId: input.payment.tenantId,
    space: isSpaceId(input.payment.space) ? input.payment.space : undefined,
    metadata: {
      reason: input.reason,
      invoiceId: input.invoiceId,
      paymentId: input.payment.id,
      externalPaymentId: input.payment.externalId,
      paymentStatus: input.providerResult.status,
      expectedAmountCents:
        input.expectedAmount == null
          ? undefined
          : moneyCents(input.expectedAmount),
      approvedAmountCents:
        input.providerResult.paidAmount == null
          ? undefined
          : moneyCents(input.providerResult.paidAmount),
      orderAmountCents:
        input.providerResult.amount == null
          ? undefined
          : moneyCents(input.providerResult.amount),
      currency: input.providerResult.currency,
      method: input.providerResult.method,
    },
  });
}

/**
 * Contexto mínimo de uma Invoice liquidada — o suficiente pra
 * `afterInvoiceSettled` decidir a orquestração pós-pagamento, nunca pra
 * decidir COMO ela virou PAID (isso é sempre responsabilidade de quem
 * chama: o claim condicional do webhook ou o de `markPaid`).
 */
export interface InvoiceSettledContext {
  id: string;
  tenantId: string;
  space: string;
  clientId: string | null;
  proposalId: string | null;
  dueDate: Date;
}

/**
 * PR9B (settlement unificado) — "Parte B" do protocolo de baixa: o que
 * acontece DEPOIS que uma Invoice já está PAID, compartilhado entre o
 * webhook do Mercado Pago (`settleInvoiceFromApprovedPayment`) e a baixa
 * manual (`markPaid`, financeiro/repository.ts). Nunca decide se/quando a
 * Invoice vira PAID — isso é sempre "Parte A", específica de cada origem
 * (claim condicional próprio, validado contra o gateway ou não).
 *
 * Sempre seguro de chamar de novo pra MESMA Invoice já liquidada (replay de
 * webhook, ou reparo manual de uma falha anterior aqui dentro): nenhum dos
 * 3 passos altera `Invoice.status`/`paidAt`/`paymentId` — só efeitos
 * colaterais próprios, cada um já idempotente/fail-closed por construção
 * (`advanceDealAfterInitialChargeSettled` só avança 1x; `reevaluateClient
 * BillingBlock` e `activateServicesForPaidProposal` recalculam a partir do
 * estado atual, nunca de um contador). Isso é o que permite reparar "Invoice
 * PAID mas Deal ainda não WON" só reexecutando este passo, sem tocar a
 * baixa em si.
 */
export async function afterInvoiceSettled(
  inv: InvoiceSettledContext,
  paidAt: Date,
  /** Contexto extra só pra observabilidade (nunca decide comportamento) —
   *  ex.: o id do pagamento externo do gateway, ausente na baixa manual. */
  context: { paymentIdExterno?: string | null } = {},
): Promise<void> {
  // Hotfix pós-#281 (item 8): este é o único dos 3 passos SEM try/catch
  // interno de propósito — uma falha aqui PRECISA propagar (nunca engolir
  // silenciosamente deixando o Client bloqueado sem ninguém saber), mas
  // primeiro loga CRITICAL pra ficar observável. Quem chama decide o que
  // fazer com a falha: o webhook simplesmente deixa subir (o replay do
  // MESMO Payment já repara depois, mesmo protocolo do financial gate);
  // `markPaid` retorna o erro pro operador, mas o retry manual (mesmo
  // comando, mesma Invoice já PAID) reexecuta este passo com segurança.
  try {
    await reevaluateClientBillingBlock(inv.clientId);
  } catch (err) {
    try {
      await logCritical({
        scope: "pagamentos",
        action: "billing-block-reevaluation",
        error: err,
        message: `Fatura ${inv.id} liquidada, mas a reavaliação de bloqueio por inadimplência falhou.`,
        space: isSpaceId(inv.space) ? inv.space : undefined,
        metadata: { invoiceId: inv.id, clientId: inv.clientId },
      });
    } catch {
      // logCritical não pode propagar por cima do erro original.
    }
    throw err;
  }

  // Financial gate do Deal (Fase 9-PR2): irmã do bloco de liberação de
  // serviço avulso abaixo — esta precisa rodar pra QUALQUER proposta
  // (avulso e recorrente), já que é o RECURRING_FEE que carrega
  // `isInitialCharge` no caso recorrente. Mesmo princípio de "nunca reverte
  // a baixa": erro aqui não desfaz a fatura já paga. Ordem restaurada
  // (correção pós-#294, item 2): o guard de `activateServicesForPaidProposal`
  // agora exclui `type: "MEETING"` (item 1), então a Task de Kickoff (criada
  // aqui dentro, via `markDealWon`) nunca é confundida com prova de
  // liberação operacional — a ordem entre os dois deixou de importar.
  if (inv.proposalId) {
    try {
      await advanceDealAfterInitialChargeSettled({
        proposalId: inv.proposalId,
        tenantId: inv.tenantId,
        space: inv.space,
      });
    } catch (err) {
      console.error(
        `[cobranca] Falha ao avançar o Deal da proposta ${inv.proposalId}:`,
        err,
      );
      try {
        await logCritical({
          scope: "pagamentos",
          action: "deal-advance",
          error: err,
          message: `Fatura ${inv.id} liquidada, mas o Deal da proposta ${inv.proposalId} não pôde ser avançado.`,
          space: isSpaceId(inv.space) ? inv.space : undefined,
          metadata: { invoiceId: inv.id, proposalId: inv.proposalId },
        });
      } catch {
        // logCritical não pode propagar — a baixa já aconteceu.
      }
    }
  }

  // Ciclo de vida do cliente SaaS (PR 4A): o pagamento confirmado recalcula
  // o estado na hora — volta a Ativo, solta o bloqueio, move o card e avisa
  // o cliente. Import dinâmico: lib/ciclo-vida importa este módulo. Mesmo
  // princípio dos passos acima: nunca desfaz nem derruba a baixa.
  if (inv.clientId) {
    try {
      const { recomputeCustomerLifecycleForClient } = await import(
        "@/lib/ciclo-vida/repository"
      );
      await recomputeCustomerLifecycleForClient({
        tenantId: inv.tenantId,
        space: inv.space,
        clientId: inv.clientId,
      });
    } catch (err) {
      try {
        await logCritical({
          scope: "pagamentos",
          action: "lifecycle-recompute",
          error: err,
          message: `Fatura ${inv.id} liquidada, mas o ciclo de vida do cliente não foi recalculado (o job horário corrige).`,
          space: isSpaceId(inv.space) ? inv.space : undefined,
          metadata: { invoiceId: inv.id, clientId: inv.clientId },
        });
      } catch {
        // logCritical não pode propagar — a baixa já aconteceu.
      }
    }
  }

  // Liberação do serviço avulso: a fatura veio de uma proposta SEM
  // recorrência (não tem contrato) e foi paga dentro da validade de 24h →
  // libera o serviço e cria as tarefas de atividade dos responsáveis. Fora
  // do prazo (paidAt > dueDate) NÃO libera — a cobrança expirou (a equipe
  // reenvia uma nova). Recorrente/híbrido não passam por aqui: são
  // liberados na assinatura do contrato. Silencioso: erro na liberação não
  // pode reverter a baixa da fatura.
  if (inv.proposalId && isSpaceId(inv.space) && paidAt <= inv.dueDate) {
    try {
      const proposal = await getProposal(inv.proposalId, inv.space);
      if (proposal && !hasAnyRecurringItem(proposal.items)) {
        await activateServicesForPaidProposal(
          inv.proposalId,
          inv.space,
          paidAt,
        );
      }
    } catch (err) {
      console.error(
        `[cobranca] Falha ao liberar serviço avulso da proposta ${inv.proposalId}:`,
        err,
      );
      // CRITICAL: a fatura JÁ foi liquidada — o cliente pagou e o sistema já
      // reconhece o pagamento, mas o serviço/tarefas dele não saíram.
      // Inconsistência financeira silenciosa se não ficar visível aqui
      // (este catch, de propósito, nunca propaga — reverter a baixa da
      // fatura por causa disso seria pior que a inconsistência).
      try {
        await logCritical({
          scope: "pagamentos",
          action: "payment-settlement",
          error: err,
          message: `Fatura ${inv.id} liquidada, mas a liberação do serviço da proposta ${inv.proposalId} falhou.`,
          space: isSpaceId(inv.space) ? inv.space : undefined,
          metadata: {
            invoiceId: inv.id,
            proposalId: inv.proposalId,
            paymentIdExterno: context.paymentIdExterno ?? undefined,
          },
        });
      } catch {
        // logCritical não deveria lançar — se lançar, também não pode
        // propagar (mesma regra do catch acima).
      }
    }
  }

  // Recibo de pagamento (Etapa 14) — best-effort; nunca propaga.
  try {
    await notifyPaymentConfirmedAfterSettlement(inv, paidAt);
  } catch {
    // notifyPaymentConfirmedAfterSettlement já engole falhas internas.
  }
}

/**
 * Dá baixa somente com um Payment local e uma reconsulta autenticada do
 * Mercado Pago. A atualização PENDING → PAID é condicional e, portanto,
 * idempotente mesmo com webhook e polling concorrentes.
 */
export async function settleInvoiceFromApprovedPayment(
  payment: InvoiceSettlementPayment,
  providerResult: PaymentResult,
): Promise<boolean> {
  const reference = payment.reference;
  if (!reference?.startsWith("invoice:")) return false;
  const invoiceId = reference.slice("invoice:".length);
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      tenantId: true,
      status: true,
      type: true,
      amount: true,
      paymentId: true,
      paidAt: true,
      deletedAt: true,
      clientId: true,
      proposalId: true,
      dueDate: true,
      space: true,
      paidAmount: true,
    },
  });
  if (!inv) {
    await logRejectedInvoiceSettlement({
      reason: "invoice_not_found",
      invoiceId,
      payment,
      providerResult,
    });
    return false;
  }

  const expectedAmount = Number(inv.amount);
  const expectedProviderReference = mercadoPagoExternalReference(reference);
  // Recebimento parcial já registrado: o gateway cobrou o valor INTEGRAL
  // (link anterior ao parcial). Quitar automaticamente contaria a parte
  // recebida duas vezes — fica para conciliação humana, sem descartar o
  // Payment (aparece em "Pagamentos a conciliar").
  const alreadyPartiallyPaid =
    inv.status === "PENDING" && Number(inv.paidAmount ?? 0) > 0;
  const invalidReason =
    inv.deletedAt || inv.type !== "RECEIVABLE"
      ? "invoice_not_payable"
      : alreadyPartiallyPaid
        ? "invoice_partially_paid"
        : providerResult.status !== "approved" || payment.status !== "approved"
          ? "payment_not_approved"
          : payment.provider !== "mercadopago" ||
              !payment.externalId ||
              providerResult.externalId !== payment.externalId
            ? "payment_identity_mismatch"
            : !expectedProviderReference ||
                providerResult.reference !== expectedProviderReference
              ? "provider_reference_mismatch"
              : payment.tenantId !== inv.tenantId || payment.space !== inv.space
                ? "invoice_scope_mismatch"
                : moneyCents(payment.amount) !== moneyCents(expectedAmount) ||
                    providerResult.amount == null ||
                    providerResult.paidAmount == null ||
                    moneyCents(providerResult.amount) !==
                      moneyCents(expectedAmount) ||
                    moneyCents(providerResult.paidAmount) !==
                      moneyCents(expectedAmount)
                  ? "payment_amount_mismatch"
                  : payment.currency !== "BRL" ||
                      providerResult.currency !== "BRL"
                    ? "payment_currency_mismatch"
                    : payment.method &&
                        providerResult.method &&
                        payment.method !== providerResult.method
                      ? "payment_method_mismatch"
                      : null;

  if (invalidReason) {
    await logRejectedInvoiceSettlement({
      reason: invalidReason,
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }

  if (inv.status === "PAID") {
    if (inv.paymentId === payment.id) {
      // Replay seguro do MESMO Payment/Invoice (webhook duplicado, polling
      // concorrente) — nunca reescreve status/paidAt/paymentId, mas
      // REEXECUTA a orquestração pós-pagamento. Isso é o que permite
      // reparar "Invoice PAID mas Deal ainda não WON" por uma falha
      // anterior aqui dentro: um replay legítimo do mesmo pagamento sempre
      // pode tentar de novo, sem duplicar nada (cada passo de
      // `afterInvoiceSettled` já é idempotente).
      await afterInvoiceSettled(inv, inv.paidAt ?? new Date(), {
        paymentIdExterno: payment.externalId,
      });
      return true;
    }
    if (inv.paymentId === null) {
      // PR9B (item 5, cenário B): uma baixa MANUAL já marcou esta Invoice
      // PAID antes do Payment do gateway chegar. Nunca sobrescreve a
      // origem manual silenciosamente — o Payment aprovado fica registrado
      // (quem chamou já fez `recordPayment` antes desta função), mas a
      // Invoice não é tocada. Conflito de reconciliação explícito, sem PII.
      await logRejectedInvoiceSettlement({
        reason: "invoice_already_paid_manually",
        invoiceId,
        payment,
        providerResult,
        expectedAmount,
      });
      await logCommercialEvent({
        tenantId: inv.tenantId,
        space: isSpaceId(inv.space) ? inv.space : "marketing",
        type: "payment.invoice_already_paid_manually",
        message:
          "Pagamento aprovado no gateway chegou depois de uma baixa manual — Payment registrado, Invoice não alterada.",
        invoiceId: inv.id,
        metadata: { invoiceId: inv.id, paymentId: payment.id },
      });
      return false;
    }
    // Paga por um Payment DIFERENTE de verdade (não o cenário manual acima)
    // — nunca deveria acontecer sem um bug em outro lugar; fail closed.
    await logRejectedInvoiceSettlement({
      reason: "invoice_already_paid_by_another_payment",
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }
  if (inv.status !== "PENDING") {
    await logRejectedInvoiceSettlement({
      reason: "invoice_not_pending",
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }

  const paymentAlreadyUsed = await prisma.invoice.findFirst({
    where: { paymentId: payment.id, id: { not: inv.id } },
    select: { id: true },
  });
  if (paymentAlreadyUsed) {
    await logRejectedInvoiceSettlement({
      reason: "payment_already_used",
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }

  const paidAt = new Date();
  let claimed = false;
  try {
    // Baixa + recebimento individual (M9) na mesma transação.
    claimed = await prisma.$transaction(async (tx) => {
      const update = await tx.invoice.updateMany({
        // `paidAmount: null`: um recebimento parcial que entrou depois da
        // leitura impede a baixa integral automática (nunca conta duas vezes).
        where: {
          id: inv.id,
          status: "PENDING",
          paymentId: null,
          paidAmount: null,
        },
        data: { status: "PAID", paidAt, paymentId: payment.id },
      });
      if (update.count !== 1) return false;
      await tx.invoiceReceipt.create({
        data: {
          tenantId: inv.tenantId,
          space: inv.space,
          invoiceId: inv.id,
          amountCents: moneyCents(expectedAmount) ?? 0,
          paidAt,
          method: payment.method ?? null,
          source: "GATEWAY",
          paymentId: payment.id,
        },
      });
      return true;
    });
  } catch {
    await logRejectedInvoiceSettlement({
      reason: "payment_claim_conflict",
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }

  if (!claimed) {
    const current = await prisma.invoice.findUnique({
      where: { id: inv.id },
      select: { status: true, paymentId: true, paidAt: true },
    });
    if (current?.status === "PAID" && current.paymentId === payment.id) {
      // Perdeu a corrida do claim pra OUTRA chamada deste MESMO Payment
      // (concorrência real, não um replay sequencial) — reexecuta a
      // orquestração pós-pagamento pelo mesmo motivo do replay acima: pode
      // reparar uma falha da chamada vencedora, nunca duplica (idempotente).
      await afterInvoiceSettled(inv, current.paidAt ?? paidAt, {
        paymentIdExterno: payment.externalId,
      });
      return true;
    }
    await logRejectedInvoiceSettlement({
      reason: "invoice_claim_conflict",
      invoiceId,
      payment,
      providerResult,
      expectedAmount,
    });
    return false;
  }

  await afterInvoiceSettled(inv, paidAt, {
    paymentIdExterno: payment.externalId,
  });
  return true;
}

/** E-mail de fim de teste do ciclo de vida (lib/ciclo-vida) — a 1ª cobrança. */
const LIFECYCLE_CHARGE_EMAIL_EVENT = "lifecycle.awaiting_payment";

/** Ainda pode sair: aguardando, em envio ou em nova tentativa (WAITING). */
async function lifecycleChargeEmailInFlight(
  clientId: string | null,
): Promise<boolean> {
  if (!clientId) return false;
  const inFlight = await prisma.emailDeliveryQueue.findFirst({
    where: {
      clientId,
      eventKey: LIFECYCLE_CHARGE_EMAIL_EVENT,
      status: { in: ["WAITING", "PROCESSING"] },
    },
    select: { id: true },
  });
  return Boolean(inFlight);
}

/** Bloqueia/desbloqueia manualmente um cliente (override do painel). */
export async function setClientBillingBlock(
  clientId: string,
  blocked: boolean,
): Promise<void> {
  await prisma.client.update({
    where: { id: clientId },
    data: {
      billingBlocked: blocked,
      billingBlockedAt: blocked ? new Date() : null,
    },
  });
}

/**
 * Ciclo de cobrança de um espaço (chamado pelo cron):
 * (a) envia o link das faturas a receber cujo vencimento chegou (dentro de
 *     CHARGE_LEAD_DAYS) e que ainda não foram cobradas;
 * (b) bloqueia o cliente de faturas vencidas há mais de 15 dias.
 */
export async function runBillingCycle(
  space: SpaceId,
): Promise<BillingCycleResult> {
  const today = startOfToday();
  const chargeLimit = addDays(today, CHARGE_LEAD_DAYS);
  const blockLimit = addDays(today, -BILLING_BLOCK_GRACE_DAYS);

  // (a) Enviar cobranças pendentes com vencimento próximo/chegado.
  // clientId obrigatório: TO = FINANCE ?? Client.email (sem inferir Client).
  // Não exige Client.email preenchido — destinatário funcional cobre o gap.
  const toCharge = await prisma.invoice.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      chargeSentAt: null,
      dueDate: { lte: chargeLimit },
      clientId: { not: null },
    },
    select: { id: true, contractId: true, clientId: true },
  });
  let charged = 0;
  let blockedByContract = 0;
  for (const { id, contractId, clientId } of toCharge) {
    // Contrato ainda não assinado (ou cancelado) não é erro — é a regra. Filtra
    // antes de chamar `sendChargeEmail` pra não encher o log de exceções
    // esperadas a cada rodada do cron.
    const gate = await checkContractBillingGate(contractId);
    if (!gate.allowed) {
      blockedByContract++;
      continue;
    }
    // O aviso de fim de teste do ciclo de vida JÁ é a cobrança desta fatura:
    // enquanto ele está na fila, esta rodada espera. Se ele morrer (FAILED)
    // ou for cancelado sem sair, a fatura continua sem `chargeSentAt` e esta
    // cobrança assume na rodada seguinte — nunca fica sem aviso.
    if (await lifecycleChargeEmailInFlight(clientId)) continue;
    try {
      await sendChargeEmail(id);
      charged++;
    } catch (err) {
      console.error("[cobranca] falha ao enviar cobrança", id, err);
      // Complementa (não substitui) o billing.emission_failed que
      // sendChargeEmail já grava pro caso "e-mail não saiu" — este WARN
      // também cobre as falhas técnicas anteriores a esse ponto (token,
      // provedor de e-mail lançando) que hoje não têm nenhum log técnico.
      try {
        await logWarn({
          scope: "financeiro",
          action: "billing-cycle",
          error: err,
          message: `Falha ao enviar cobrança da fatura ${id}.`,
          space,
          metadata: { invoiceId: id, contractId: contractId ?? undefined },
        });
      } catch {
        // logWarn não deveria lançar — se lançar, não pode interromper o
        // lote (o cron continua pras próximas cobranças).
      }
    }
  }

  // (b) Bloquear clientes com fatura vencida há +15 dias.
  const overdue = await prisma.invoice.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      dueDate: { lt: blockLimit },
      clientId: { not: null },
      client: { is: { billingBlocked: false } },
    },
    select: { clientId: true },
    distinct: ["clientId"],
  });
  let blocked = 0;
  for (const { clientId } of overdue) {
    if (!clientId) continue;
    await setClientBillingBlock(clientId, true);
    blocked++;
  }

  // (c) Expirar cobranças avulsas de 24h não pagas: fatura a receber de uma
  // proposta SEM recorrência, ainda pendente, com o prazo (dueDate = aceite +
  // 24h) já vencido → cancela a fatura e marca a proposta como Expirada; o
  // serviço NÃO é liberado (decisão 2026-07-23). O gate de paidAt<=dueDate no
  // settle já impede a liberação por pagamento tardio; este passo só fecha o
  // ciclo (status). Faturas de setup de contratos recorrentes têm proposalId
  // mas a proposta é recorrente → não entram aqui.
  const now = new Date();
  const staleCharges = await prisma.invoice.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      proposalId: { not: null },
      dueDate: { lt: now },
    },
    select: { id: true, proposalId: true },
  });
  let expired = 0;
  for (const charge of staleCharges) {
    if (!charge.proposalId) continue;
    try {
      const proposal = await getProposal(
        charge.proposalId,
        isSpaceId(space) ? space : undefined,
      );
      if (!proposal || hasAnyRecurringItem(proposal.items)) continue;
      if (proposal.status !== "ACCEPTED") continue;
      await prisma.$transaction([
        prisma.invoice.update({
          where: { id: charge.id },
          data: { status: "CANCELLED" },
        }),
        prisma.proposal.update({
          where: { id: charge.proposalId },
          data: { status: "EXPIRED" },
        }),
      ]);
      expired++;
    } catch (err) {
      console.error(
        "[cobranca] falha ao expirar cobrança avulsa",
        charge.id,
        err,
      );
      // Sem CommercialFlowEvent equivalente hoje (este passo nunca gravou um
      // evento comercial, sucesso ou falha) — WARN é o único registro.
      try {
        await logWarn({
          scope: "financeiro",
          action: "billing-cycle",
          error: err,
          message: `Falha ao expirar a cobrança avulsa ${charge.id}.`,
          space,
          metadata: {
            invoiceId: charge.id,
            proposalId: charge.proposalId ?? undefined,
          },
        });
      } catch {
        // logWarn não deveria lançar — se lançar, não pode interromper o
        // lote (o cron continua pras próximas cobranças avulsas).
      }
    }
  }

  return { space, charged, blocked, expired, blockedByContract };
}
