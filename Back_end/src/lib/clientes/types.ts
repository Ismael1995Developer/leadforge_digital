/**
 * Tipos compartilhados do módulo de Clientes (LeadForge OS — Fase 1).
 * Os tipos de entrada (create/update) são inferidos dos schemas Zod em
 * `./validation` — validação e tipos numa única fonte.
 */

import type { Client, ClientStatus, ClientPersonType } from "@prisma/client";

export type { ClientStatus, ClientPersonType };

export const CLIENT_STATUSES: ClientStatus[] = [
  "LEAD",
  "NEGOTIATION",
  "ACTIVE",
  "PAUSED",
  "CANCELLED",
];

/** Rótulos em PT-BR para exibição na UI. */
export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  LEAD: "Lead",
  NEGOTIATION: "Negociação",
  ACTIVE: "Ativo",
  PAUSED: "Pausado",
  CANCELLED: "Cancelado",
};

export const CLIENT_PERSON_TYPES: ClientPersonType[] = ["PF", "PJ"];

export const CLIENT_PERSON_TYPE_LABELS: Record<ClientPersonType, string> = {
  PF: "Pessoa Física",
  PJ: "Pessoa Jurídica",
};

/** Registro de cliente serializado para a UI (datas em ISO string). */
export interface ClientDTO
  extends Omit<
    Client,
    "createdAt" | "updatedAt" | "startDate" | "deletedAt" | "billingBlockedAt"
  > {
  startDate: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  billingBlockedAt: string | null;
}

/** Serializa um Client do Prisma para o DTO da UI (datas em ISO). Vive aqui
 *  (não em repository.ts) pra `identity.ts` poder importar sem criar
 *  ciclo — repository.ts também importa este arquivo. */
export function toClientDTO(c: Client): ClientDTO {
  return {
    ...c,
    startDate: c.startDate ? c.startDate.toISOString() : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    billingBlockedAt: c.billingBlockedAt
      ? c.billingBlockedAt.toISOString()
      : null,
  };
}

/** Filtros aceitos pela listagem paginada. */
export interface ClientListFilters {
  q?: string;
  status?: ClientStatus;
  segment?: string;
  page?: number;
}

/** Contagem por status (para os cards de resumo). */
export interface ClientListStats {
  total: number;
  lead: number;
  negotiation: number;
  active: number;
  paused: number;
  cancelled: number;
}

export interface ClientListResult {
  total: number;
  page: number;
  pageSize: number;
  stats: ClientListStats;
  clients: ClientDTO[];
}
