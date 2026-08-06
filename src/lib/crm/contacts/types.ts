/**
 * Tipos do módulo de Contatos do CRM (pessoa vinculada a um negócio,
 * separada da empresa/cliente) — LeadForge OS, CRM Fase 1.
 */

import type { CrmContact } from "@prisma/client";

/** Contato serializado para a UI (datas em ISO). */
export interface CrmContactDTO
  extends Omit<
    CrmContact,
    "consentAt" | "createdAt" | "updatedAt" | "deletedAt"
  > {
  consentAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Nome da empresa vinculada (quando houver). */
  clientName?: string | null;
}

export interface CrmContactListFilters {
  q?: string;
  clientId?: string;
}

/** Registro existente que colide com e-mail/telefone/whatsapp informado. */
export interface CrmContactDuplicate {
  id: string;
  name: string;
  matchedBy: "email" | "phone" | "whatsapp";
  clientName?: string | null;
}
