/**
 * Tipos do módulo Cobrança — o "elo" entre uma fatura a receber (Invoice), o
 * link público de pagamento e o Payment do Mercado Pago.
 */

import type { CompanyInfoDTO } from "@backend/lib/empresa/types";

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
  /** Proposta de lead: o pagamento não cria o cliente. O link vai por e-mail. */
  registrationPending?: boolean;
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
  /**
   * Métodos que esta cobrança aceita, derivados do snapshot da proposta aceita
   * (Pix com desconto só quita no Pix). Ausente = sem restrição de proposta.
   */
  allowedMethods?: ("pix" | "credit_card" | "debit_card" | "boleto")[];
  /**
   * Cobrança aberta pelo checkout do site da Ultratech: destino FIXO do botão
   * "Voltar para a Ultratech" (o status vai junto, de uma lista fechada).
   */
  returnUrl?: string;
}

export interface BillingCycleResult {
  space: string;
  charged: number;
  blocked: number;
  /** Faturas puladas porque o contrato ainda não está assinado (não é erro). */
  blockedByContract: number;
}
