/**
 * Tipos do módulo Cobrança — o "elo" entre uma fatura a receber (Invoice), o
 * link público de pagamento e o Payment do Mercado Pago.
 */

import type { CompanyInfoDTO } from "@/lib/empresa/types";

/** Dados que a página pública /cobranca/[token] precisa renderizar. */
export interface CobrancaView {
  invoice: {
    id: string;
    description: string;
    amount: number;
    dueDate: string;
    status: "PENDING" | "PAID" | "CANCELLED";
    space: string;
  };
  clientName: string | null;
  clientEmail: string | null;
  /** CPF/CNPJ do cliente já cadastrado (quando houver) — pré-preenche a
   *  identificação no checkout, obrigatória pro boleto. */
  clientDocType: "CPF" | "CNPJ" | null;
  clientDocNumber: string | null;
  /** WhatsApp do cliente (quando cadastrado) — sinal antifraude opcional. */
  clientPhone: string | null;
  /** Endereço já cadastrado (quando completo) — alimenta o payerAddress do
   *  checkout (obrigatório pro boleto; sinal antifraude no Pix/cartão). */
  clientAddress: {
    zipCode: string;
    streetName: string;
    streetNumber: string;
    neighborhood?: string;
    city: string;
    state: string;
  } | null;
  company: CompanyInfoDTO;
  /** Nome do negócio (espaço) que está cobrando — cabeçalho da página/e-mail. */
  brandName: string;
}

export interface BillingCycleResult {
  space: string;
  charged: number;
  blocked: number;
  /** Cobranças avulsas de 24h que venceram sem pagamento (proposta → Expirada). */
  expired: number;
  /** Faturas puladas porque o contrato ainda não está assinado (não é erro). */
  blockedByContract: number;
}
