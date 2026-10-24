/**
 * Paleta permitida pra pipelines/etapas/itens de catálogo do CRM — mesma
 * paleta de Back_end/src/lib/whatsapp/departments/constants.ts, reaproveitada pra
 * manter consistência visual entre os catálogos configuráveis do painel.
 */
export const CRM_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#4b5563",
] as const;
export type CrmColor = (typeof CRM_COLORS)[number];
