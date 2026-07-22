/**
 * LeadForge Precifica — Fase 2: tipos, rótulos e DTOs do catálogo (client-safe).
 * SEM imports server-only (nada de prisma/next/headers) para poder ser usado em
 * componentes "use client". O repositório fica em catalogo.ts. Ver memory
 * leadforge-precifica.
 */

import type {
  SlaKind,
  BillingType,
  ComponentKind,
  ServiceNature,
  Recurrence,
} from "@prisma/client";

export type { SlaKind, BillingType, ComponentKind, ServiceNature };

export const BILLING_TYPES: BillingType[] = [
  "PROJECT",
  "SETUP",
  "MONTHLY",
  "YEARLY",
  "HOURLY",
  "UNIT",
  "PACKAGE",
  "HYBRID",
  "CUSTOM",
  "PERCENTAGE",
  "FIXED_PERCENTAGE",
  "SETUP_MONTHLY",
  "SETUP_MONTHLY_PERCENTAGE",
  "QUOTE",
];

export const BILLING_TYPE_LABELS: Record<BillingType, string> = {
  PROJECT: "Valor fixo",
  SETUP: "Setup",
  MONTHLY: "Mensalidade",
  YEARLY: "Anuidade",
  HOURLY: "Por hora",
  UNIT: "Por unidade",
  PACKAGE: "Por pacote",
  HYBRID: "Híbrida",
  CUSTOM: "Personalizada",
  PERCENTAGE: "Percentual",
  FIXED_PERCENTAGE: "Fixo + percentual",
  SETUP_MONTHLY: "Setup + mensalidade",
  SETUP_MONTHLY_PERCENTAGE: "Setup + mensalidade + percentual",
  QUOTE: "Sob orçamento",
};

/**
 * Natureza do serviço — substitui a antiga escolha livre de "Tipo". Cada
 * natureza define o comportamento da Recorrência e filtra os modelos de
 * cobrança compatíveis (evita combinações contraditórias como "Recorrente +
 * Sem recorrência + Mensalidade").
 */
export const SERVICE_NATURES: ServiceNature[] = [
  "AVULSO",
  "RECORRENTE",
  "HIBRIDO",
  "PERSONALIZADO",
];

export const SERVICE_NATURE_LABELS: Record<ServiceNature, string> = {
  AVULSO: "Avulso",
  RECORRENTE: "Recorrente",
  HIBRIDO: "Híbrido",
  PERSONALIZADO: "Personalizado",
};

/** Comportamento da Recorrência conforme a natureza. */
export type RecurrenceMode = "locked-empty" | "required" | "optional";

export const NATURE_RECURRENCE_MODE: Record<ServiceNature, RecurrenceMode> = {
  AVULSO: "locked-empty", // recorrência automática: sem recorrência
  RECORRENTE: "required", // periodicidade obrigatória
  HIBRIDO: "required", // setup + periodicidade obrigatória
  PERSONALIZADO: "optional", // configuração manual
};

/** Modelos de cobrança compatíveis com cada natureza (filtra o select). */
export const NATURE_BILLING_TYPES: Record<ServiceNature, BillingType[]> = {
  AVULSO: ["PROJECT", "HOURLY", "UNIT", "QUOTE", "CUSTOM"],
  RECORRENTE: [
    "MONTHLY",
    "YEARLY",
    "PACKAGE",
    "PERCENTAGE",
    "FIXED_PERCENTAGE",
    "QUOTE",
    "CUSTOM",
  ],
  HIBRIDO: [
    "SETUP_MONTHLY",
    "SETUP_MONTHLY_PERCENTAGE",
    "HYBRID",
    "SETUP",
    "QUOTE",
    "CUSTOM",
  ],
  PERSONALIZADO: [
    "PROJECT",
    "SETUP",
    "MONTHLY",
    "YEARLY",
    "HOURLY",
    "UNIT",
    "PACKAGE",
    "HYBRID",
    "CUSTOM",
    "PERCENTAGE",
    "FIXED_PERCENTAGE",
    "SETUP_MONTHLY",
    "SETUP_MONTHLY_PERCENTAGE",
    "QUOTE",
  ],
};

/** Periodicidades sugeridas por natureza quando a recorrência é obrigatória. */
export const NATURE_DEFAULT_RECURRENCE: Partial<
  Record<ServiceNature, Recurrence>
> = {
  RECORRENTE: "MONTHLY",
  HIBRIDO: "MONTHLY",
};

export const SLA_KINDS: SlaKind[] = ["DELIVERY", "SUPPORT"];

export const SLA_KIND_LABELS: Record<SlaKind, string> = {
  DELIVERY: "Entrega",
  SUPPORT: "Atendimento",
};

export const COMPONENT_KINDS: ComponentKind[] = [
  "HOURS",
  "UNIT",
  "RECURRING",
  "YEARLY",
];

export const COMPONENT_KIND_LABELS: Record<ComponentKind, string> = {
  HOURS: "Horas",
  UNIT: "Unidade",
  RECURRING: "Recorrente (mensal)",
  YEARLY: "Anual",
};

// ----------------------------- DTOs -----------------------------

export interface SlaProfileDTO {
  id: string;
  name: string;
  kind: SlaKind;
  additionalPct: number;
  requiresApproval: boolean;
  position: number;
  active: boolean;
}

/** Modelo-base de componente reutilizável (§6) — biblioteca do serviço. */
export interface ComponentTemplateDTO {
  id: string;
  name: string;
  kind: ComponentKind;
  hours: number | null;
  unitPrice: number | null;
  defaultQuantity: number;
  technicalAreaId: string | null;
  consolidatable: boolean;
  position: number;
  active: boolean;
}

/** Versão congelada do preço de um serviço (§8-10). */
export interface ServicePriceVersionDTO {
  id: string;
  serviceId: string;
  serviceName: string | null;
  version: number;
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
  baseCostPerHour: number;
  reason: string;
  createdAt: string;
}
