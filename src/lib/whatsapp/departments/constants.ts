/**
 * Paleta e ícones permitidos para departamentos (compartilhado entre
 * validação server-side e a UI de gestão em Configurações).
 */

export const DEPARTMENT_ICONS = [
  "Briefcase",
  "Headphones",
  "Wallet",
  "ShoppingCart",
  "Users",
  "Megaphone",
  "Target",
  "Wrench",
] as const;
export type DepartmentIcon = (typeof DEPARTMENT_ICONS)[number];

export const DEPARTMENT_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#4b5563",
] as const;
export type DepartmentColor = (typeof DEPARTMENT_COLORS)[number];
