/**
 * Tipos do módulo Cartões de Crédito — cadastro simples pro espaço Particular,
 * usado pelas Assinaturas (Tool.creditCardId) pra saber onde a cobrança cai.
 */

import type { CreditCard } from "@prisma/client";

/** Sugestões de bandeira (campo é texto livre). */
export const CREDIT_CARD_BRANDS = [
  "Visa",
  "Mastercard",
  "Elo",
  "American Express",
  "Outra",
];

export interface CreditCardDTO extends Omit<
  CreditCard,
  "createdAt" | "updatedAt" | "deletedAt"
> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CreditCardListFilters {
  activeOnly?: boolean;
}
