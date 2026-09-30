/**
 * LeadForge Propostas — Fase 7: máquina de estados do aceite público (§13) e
 * desconto real de Pix (§14). Funções puras — client-safe (usadas tanto no
 * repositório quanto na página pública, para o preview do valor com
 * desconto antes de round-trip ao servidor).
 */

import type { ProposalStatus } from "@prisma/client";
import {
  isRecurringProposalItem,
  proposalItemLineTotal,
  type ProposalItem,
} from "./types";
import { BadRequestError } from "@/lib/api-errors";
import { zonedDate } from "@/lib/usuarios/classify-hours";

/**
 * Transições permitidas a partir de cada estado. Só se aplica aos fluxos
 * público/semi-automático (enviar, visualizar, expirar, aceitar/recusar) —
 * o admin continua podendo corrigir o status livremente pelo painel
 * (updateProposal genérico não passa por aqui).
 */
const TRANSITIONS: Record<ProposalStatus, ProposalStatus[]> = {
  DRAFT: ["SENT", "CANCELLED"],
  SENT: ["VIEWED", "ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
  VIEWED: ["ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
  // ACEITA → CONCLUÍDA acontece na assinatura do contrato, nunca antes: é
  // esse passo que libera a cobrança. Ver contratos/repository.signContract*.
  ACCEPTED: ["COMPLETED", "CANCELLED"],
  REJECTED: [],
  EXPIRED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(
  from: ProposalStatus,
  to: ProposalStatus,
): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Hotfix pós-#283 (item 3/9): sinaliza que uma releitura FRESCA da Proposal
 * — feita sob lock/row-lock, no MESMO mecanismo que serializa a criação do
 * artefato — encontrou um status diferente do que o chamador esperava
 * (ex.: ACCEPTED virou CANCELLED entre a seleção do reconciliador e o
 * claim do artefato). Usado por `contratos/repository.createContractWithOutcome`
 * (recorrente) e `propostas/repository.syncProposalInvoice` (avulso) —
 * ambos jogam essa classe (não uma `BadRequestError` genérica) pra que
 * `ensureAcceptedProposalArtifacts` distinga essa corrida de status de
 * qualquer outra falha de dados (email/CPF/CNPJ inválido), mapeando pra
 * `{kind:"not_applicable"}` em vez de `{kind:"unresolved"}`.
 */
export class ProposalNotInExpectedStatusError extends BadRequestError {
  constructor(expectedStatus: ProposalStatus) {
    super(`A proposta não está mais no status esperado (${expectedStatus}).`);
    this.name = "ProposalNotInExpectedStatusError";
  }
}

/** Validade padrão de uma proposta nova: 7 dias corridos. */
export const PROPOSAL_VALIDITY_DAYS = 7;

/** `validUntil` padrão — preenchido na criação e editável antes do envio. */
export function defaultValidUntil(now: Date = new Date()): Date {
  return new Date(now.getTime() + PROPOSAL_VALIDITY_DAYS * 24 * 3600 * 1000);
}

/**
 * Estados em que a proposta está no ar esperando a decisão do cliente
 * ("AGUARDANDO_ACEITE" do fluxo comercial). São os únicos que a rotina de
 * expiração pode fechar.
 */
export function isAwaitingAcceptance(status: ProposalStatus): boolean {
  return status === "SENT" || status === "VIEWED";
}

/** Mesmo default de `CompanyInfo.timezone`; o servidor passa o fuso gravado. */
export const DEFAULT_PROPOSAL_TIME_ZONE = "America/Sao_Paulo";

/**
 * Menor `validUntil` que ainda vale em `now`: o dia de hoje no fuso da
 * empresa, codificado como data pura (meia-noite UTC). `validUntil` é a data
 * de calendário do campo "Válida até" — gravada como `new Date("AAAA-MM-DD")`
 * e exibida sempre com `timeZone: "UTC"` —, e o último dia é inclusivo:
 * "válida até 30/09" vale o dia 30 inteiro no fuso da empresa e vence ao
 * começar o dia 01/10 nesse fuso, nunca às 21h do dia 29 (meia-noite UTC).
 * Também serve de condição SQL (`validUntil >= isto`) para o claim do aceite.
 */
export function minValidUntilAt(now: Date, timeZone: string): Date {
  const { year, month, day } = zonedDate(now, timeZone);
  return new Date(Date.UTC(year, month - 1, day));
}

/** true quando o último dia de validade já terminou no fuso da empresa.
 *  Sem validade definida, nunca expira. */
export function isExpired(
  validUntil: Date | string | null,
  now: Date = new Date(),
  timeZone: string = DEFAULT_PROPOSAL_TIME_ZONE,
): boolean {
  if (!validUntil) return false;
  const d = typeof validUntil === "string" ? new Date(validUntil) : validUntil;
  return d.getTime() < minValidUntilAt(now, timeZone).getTime();
}

const PIX_DISCOUNT = 0.05;

/**
 * Total efetivamente cobrado conforme a forma de pagamento escolhida no
 * aceite (§14) — Pix aplica 5% de desconto real. Antes desta fase, o "Pix:
 * total×0.95" mostrado na proposta era só um texto decorativo no JSX, sem
 * afetar o total gravado nem a fatura gerada (ProposalPreview.tsx); esta
 * função passa a ser a fonte única usada tanto no preview público quanto em
 * syncProposalInvoice.
 */
export function computeFinalTotal(
  total: number,
  paymentMethod: string | null | undefined,
): number {
  if (paymentMethod === "pix") {
    return Math.round(total * (1 - PIX_DISCOUNT) * 100) / 100;
  }
  return total;
}

function round2(n: number): number {
  return Math.max(0, Math.round(n * 100) / 100);
}

/** Retrato dos valores de UMA proposta com N itens (Fase 9 — antes só o
 *  primeiro item era considerado em toda a cadeia de dinheiro: fatura,
 *  contrato, total exibido). Bruto = soma sem desconto; líquido = com o
 *  desconto percentual da proposta já aplicado. */
export interface ProposalAmountBreakdown {
  /** Soma de todos os itens recorrentes (price × qty), sem desconto. */
  recurringGross: number;
  /** Idem, com o desconto percentual aplicado. */
  recurringNet: number;
  /** Soma do setup dos itens recorrentes (combo.setupPrice × qty) + o preço
   *  cheio de todo item avulso (price × qty) — mesmo balde usado hoje pra
   *  gerar a linha SETUP da fatura. Sem desconto. */
  setupGross: number;
  /** Idem, com o desconto percentual aplicado. */
  setupNet: number;
  /** true quando pelo menos 1 item é recorrente — decide se a proposta gera
   *  contrato (ver isRecurringProposalItem/hasAnyRecurringItem). */
  hasRecurring: boolean;
}

/**
 * Fonte única do split recorrente/avulso — usada por
 * syncProposalInvoice(propostas/repository.ts), buildContractContent
 * (contratos/template.ts) e renderTemplate (contratos/template-render.ts).
 * Antes desta fase cada um desses três lugares reimplementava a mesma conta
 * lendo só `items[0]` — itens além do primeiro nunca entravam na fatura nem
 * no valor do contrato. Pura, client-safe (mesmo motivo de computeFinalTotal
 * acima): o preview usa pra mostrar o resumo antes do round-trip ao servidor.
 */
export function splitProposalAmounts(
  items: ProposalItem[],
  discountPercent: number | null | undefined,
): ProposalAmountBreakdown {
  const factor = 1 - (discountPercent ?? 0) / 100;
  let recurringGross = 0;
  let setupGross = 0;
  let hasRecurring = false;
  for (const item of items) {
    const lineTotal = proposalItemLineTotal(item);
    if (isRecurringProposalItem(item)) {
      hasRecurring = true;
      recurringGross += lineTotal;
      const setupQty = item.quantity && item.quantity > 0 ? item.quantity : 1;
      setupGross += (item.setupPrice ?? 0) * setupQty;
    } else {
      setupGross += lineTotal;
    }
  }
  return {
    recurringGross,
    recurringNet: round2(recurringGross * factor),
    setupGross,
    setupNet: round2(setupGross * factor),
    hasRecurring,
  };
}
