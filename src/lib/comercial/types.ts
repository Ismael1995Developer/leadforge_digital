/**
 * Tipos compartilhados do módulo Comercial (Serviços & Combos) — LeadForge OS Fase 3.
 */

import type {
  Service,
  Combo,
  ServiceType,
  Recurrence,
  ComboStatus,
} from "@prisma/client";
import type { ChecklistItem } from "@/lib/tarefas/types";

export type { ServiceType, Recurrence, ComboStatus, ChecklistItem };

export const SERVICE_TYPES: ServiceType[] = [
  "RECURRING",
  "SETUP",
  "ONE_OFF",
  "CONSULTING",
  "MAINTENANCE",
];

export const SERVICE_TYPE_LABELS: Record<ServiceType, string> = {
  RECURRING: "Recorrente",
  SETUP: "Setup",
  ONE_OFF: "Avulso",
  CONSULTING: "Consultoria",
  MAINTENANCE: "Manutenção",
};

export const RECURRENCES: Recurrence[] = [
  "MONTHLY",
  "BIWEEKLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "YEARLY",
];

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  MONTHLY: "Mensal",
  BIWEEKLY: "Quinzenal",
  QUARTERLY: "Trimestral",
  SEMIANNUAL: "Semestral",
  YEARLY: "Anual",
};

export const COMBO_STATUSES: ComboStatus[] = ["ACTIVE", "ANALYSIS", "ARCHIVED"];

export const COMBO_STATUS_LABELS: Record<ComboStatus, string> = {
  ACTIVE: "Ativo",
  ANALYSIS: "Em Análise",
  ARCHIVED: "Arquivado",
};

/** Serviço serializado para a UI (Decimal → number, datas → ISO). */
export interface ServiceDTO
  extends Omit<
    Service,
    | "minPrice"
    | "idealPrice"
    | "premiumPrice"
    | "defaultHours"
    | "directCosts"
    | "checklist"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  minPrice: number | null;
  idealPrice: number | null;
  premiumPrice: number | null;
  // Precifica Fase 2: campos do motor (Decimal → number).
  defaultHours: number | null;
  directCosts: number | null;
  checklist: ChecklistItem[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Serviço resumido vinculado a um combo. */
export interface ComboServiceRef {
  id: string;
  name: string;
}

/** Combo serializado para a UI (com a lista de serviços que o compõem). */
export interface ComboDTO
  extends Omit<
    Combo,
    | "minPrice"
    | "idealPrice"
    | "premiumPrice"
    | "setupPrice"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  minPrice: number | null;
  idealPrice: number | null;
  premiumPrice: number | null;
  setupPrice: number | null;
  services: ComboServiceRef[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ServiceListFilters {
  q?: string;
  type?: ServiceType;
  active?: boolean;
}

export interface ComboListFilters {
  q?: string;
  status?: ComboStatus;
}

export interface ComercialStats {
  services: number;
  combos: number;
  activeCombos: number;
}
