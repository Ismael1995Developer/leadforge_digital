/**
 * LeadForge Precifica — Fase 2: tipos, rótulos e DTOs do catálogo (client-safe).
 * SEM imports server-only (nada de prisma/next/headers) para poder ser usado em
 * componentes "use client". O repositório fica em catalogo.ts. Ver memory
 * leadforge-precifica.
 */

import type { SlaKind, BillingType, ComponentKind } from "@prisma/client";

export type { SlaKind, BillingType, ComponentKind };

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
];

export const BILLING_TYPE_LABELS: Record<BillingType, string> = {
  PROJECT: "Projeto único",
  SETUP: "Setup",
  MONTHLY: "Mensalidade",
  YEARLY: "Anuidade",
  HOURLY: "Por hora",
  UNIT: "Por unidade",
  PACKAGE: "Por pacote",
  HYBRID: "Híbrida",
  CUSTOM: "Personalizada",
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

export interface ServiceCategoryDTO {
  id: string;
  name: string;
  position: number;
  active: boolean;
}

export interface ComplexityProfileDTO {
  id: string;
  name: string;
  multiplier: number;
  scoreMax: number | null;
  position: number;
  active: boolean;
}

export interface SlaProfileDTO {
  id: string;
  name: string;
  kind: SlaKind;
  additionalPct: number;
  requiresApproval: boolean;
  position: number;
  active: boolean;
}
