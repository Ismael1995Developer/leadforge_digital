/**
 * Tipos do catálogo configurável de Tags/Objeções/Motivos de perda do CRM —
 * LeadForge OS, CRM Fase 2. Um modelo único (CrmCatalogItem) pros três, kind
 * mantém a separação (nunca aparecem misturados numa mesma tela/dropdown).
 */

import type { CrmCatalogKind } from "@prisma/client";

export type { CrmCatalogKind };

export const CRM_CATALOG_KINDS: CrmCatalogKind[] = [
  "TAG",
  "OBJECTION",
  "LOSS_REASON",
];

export const CRM_CATALOG_KIND_LABELS: Record<CrmCatalogKind, string> = {
  TAG: "Tag",
  OBJECTION: "Objeção",
  LOSS_REASON: "Motivo de perda",
};

export interface CrmCatalogItemDTO {
  id: string;
  space: string;
  kind: CrmCatalogKind;
  name: string;
  slug: string;
  color: string | null;
  description: string | null;
  order: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
