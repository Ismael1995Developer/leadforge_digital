/**
 * Tipos do Cofre de Acessos — LeadForge OS Fase 4.
 *
 * Importante: senha é opcional e, quando preenchida, fica criptografada no banco.
 * A listagem só indica se existe senha; o valor só aparece ao abrir um registro.
 */

import type { ClientAccess, AccessStatus } from "@prisma/client";

export type { AccessStatus };

export const ACCESS_STATUSES: AccessStatus[] = [
  "PENDING",
  "REQUESTED",
  "RECEIVED",
  "ACTIVE",
  "REVOKED",
];

export const ACCESS_STATUS_LABELS: Record<AccessStatus, string> = {
  PENDING: "Pendente",
  REQUESTED: "Solicitado",
  RECEIVED: "Recebido",
  ACTIVE: "Ativo",
  REVOKED: "Revogado",
};

/** Classes Tailwind do badge de status. */
export const ACCESS_STATUS_STYLES: Record<AccessStatus, string> = {
  PENDING: "bg-orange-500/15 text-orange-300",
  REQUESTED: "bg-cyan-500/15 text-cyan-300",
  RECEIVED: "bg-indigo-500/15 text-indigo-300",
  ACTIVE: "bg-emerald-500/15 text-emerald-300",
  REVOKED: "bg-red-500/15 text-red-300",
};

/** Plataformas sugeridas (campo é texto livre). */
export const ACCESS_PLATFORMS = [
  "Meta Ads",
  "Google Ads",
  "Google Business",
  "Instagram",
  "Facebook",
  "WordPress",
  "Hospedagem",
  "Domínio",
  "E-mail",
  "Analytics",
  "Search Console",
  "TikTok",
  "Outro",
];

export interface AccessDTO
  extends Omit<
    ClientAccess,
    "createdAt" | "updatedAt" | "deletedAt" | "secretEnc"
  > {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
  /** Indica que há senha guardada (sem expor o valor — usado na lista). */
  hasPassword: boolean;
  /** Senha decifrada — só presente ao abrir 1 acesso (GET por id), nunca na lista. */
  password?: string | null;
}

export interface AccessListFilters {
  q?: string;
  status?: AccessStatus;
  clientId?: string;
}

export interface AccessStats {
  total: number;
  /** Com acesso (ACTIVE). */
  active: number;
  /** Em resolução (PENDING + REQUESTED + RECEIVED). */
  pending: number;
}
