/**
 * Paleta permitida pra etiquetas de Task — mesma paleta de
 * Back_end/src/lib/crm/constants.ts / Back_end/src/lib/whatsapp/departments/constants.ts,
 * reaproveitada pra manter consistência visual entre os catálogos
 * configuráveis do painel. Cor nunca vem livre do usuário — sempre um destes
 * 8 hex.
 */
export const TASK_TAG_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#4b5563",
] as const;
export type TaskTagColor = (typeof TASK_TAG_COLORS)[number];
