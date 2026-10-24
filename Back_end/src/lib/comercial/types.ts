/**
 * Tipos compartilhados do módulo Comercial (Serviços & Combos) — LeadForge OS Fase 3.
 */

import type {
  Service,
  Combo,
  ServiceType,
  Recurrence,
  ComboStatus,
  ComboDiscountType,
  ComponentKind,
} from "@prisma/client";
import type { ChecklistItem } from "@backend/lib/tarefas/types";
import type { ExternalAddonLinkDTO } from "@backend/lib/external-addons/types";

export type {
  ServiceType,
  Recurrence,
  ComboStatus,
  ComboDiscountType,
  ChecklistItem,
};

export const COMBO_DISCOUNT_TYPES: ComboDiscountType[] = [
  "NONE",
  "PERCENT",
  "FIXED",
];

export const COMBO_DISCOUNT_TYPE_LABELS: Record<ComboDiscountType, string> = {
  NONE: "Nenhum",
  PERCENT: "Percentual",
  FIXED: "Valor fixo",
};

/** Componente de um serviço (Precifica Fase 2, §9). */
export interface ServiceComponentDTO {
  id: string;
  serviceId: string;
  name: string;
  kind: ComponentKind;
  hours: number | null;
  unitPrice: number | null;
  defaultQuantity: number;
  technicalAreaId: string | null;
  /** Consolidável no combo (§11) — evita duplicar o componente quando o combo repete o serviço. */
  consolidatable: boolean;
  position: number;
}

/** Adicional opcional de um serviço (Precifica Fase 2). */
export interface ServiceAddonDTO {
  id: string;
  serviceId: string;
  name: string;
  price: number | null;
  hours: number | null;
  recurring: boolean;
  position: number;
}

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
    | "marketMinPrice"
    | "marketAvgPrice"
    | "marketMaxPrice"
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
  // Precifica Fase 4: faixa de mercado (Decimal → number).
  marketMinPrice: number | null;
  marketAvgPrice: number | null;
  marketMaxPrice: number | null;
  checklist: ChecklistItem[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Componentes/adicionais (preenchidos só no detalhe, ver getService). */
  components?: ServiceComponentDTO[];
  addons?: ServiceAddonDTO[];
  externalAddons?: ExternalAddonLinkDTO[];
}

/** Serviço resumido vinculado a um combo. */
export interface ComboServiceRef {
  id: string;
  name: string;
  /** Quantidade do serviço no combo (Precifica Fase 2, default 1). */
  quantity: number;
}

/** Combo serializado para a UI (com a lista de serviços que o compõem). */
export interface ComboDTO
  extends Omit<
    Combo,
    | "minPrice"
    | "idealPrice"
    | "premiumPrice"
    | "setupPrice"
    | "discountValue"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  minPrice: number | null;
  idealPrice: number | null;
  premiumPrice: number | null;
  setupPrice: number | null;
  // Precifica Fase 5: desconto do combo (Decimal → number).
  discountValue: number | null;
  services: ComboServiceRef[];
  externalAddons: ExternalAddonLinkDTO[];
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

/** Card de número no topo da aba Comercial — cada aba (Serviços, Propostas,
 *  CRM...) reporta os seus, em vez de um bloco genérico fixo. */
export interface ComercialTabStat {
  label: string;
  value: string;
}
