/**
 * Notificações do cliente SaaS (Feature-053): categorias, padrões e a regra
 * pura de preferência. Sem banco aqui, para a regra ser testada e usada pelas
 * telas sem arrastar o servidor.
 */

export const CLIENT_CATEGORIES = [
  "SYSTEM",
  "FINANCIAL",
  "SUPPORT",
  "UPDATES",
  "PROMOTIONS",
  "LOYALTY",
  "ONBOARDING",
] as const;

export type ClientCategory = (typeof CLIENT_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<ClientCategory, string> = {
  SYSTEM: "Sistema",
  FINANCIAL: "Financeiro",
  SUPPORT: "Suporte",
  UPDATES: "Atualizações",
  PROMOTIONS: "Promoções",
  LOYALTY: "Fidelidade",
  ONBOARDING: "Primeiros passos",
};

/** Categorias que o cliente não pode desligar (assinatura, segurança, aviso técnico). */
export const ALWAYS_ON: readonly ClientCategory[] = ["SYSTEM", "FINANCIAL"];

/**
 * No LegisPro o sino é do administrador do escritório e só traz assuntos de
 * conta: cobrança e hierarquia administrativa (decisão do dono, 2026-11-24).
 * Aviso de processo para o responsável é do próprio LegisPro (lembretes), não
 * desta central. Mudar o escopo é mudar esta lista.
 */
export const LEGISPRO_CATEGORIES: readonly ClientCategory[] = [
  "FINANCIAL",
  "SYSTEM",
];

/** Marketing é opt-in; as demais ligadas por padrão. */
export function defaultEnabled(category: ClientCategory): boolean {
  return category !== "PROMOTIONS";
}

export const PRODUCTS = ["leadforge_flow", "erp_juridico"] as const;
export type ClientProduct = (typeof PRODUCTS)[number];

/**
 * Regra pura: a notificação chega à pessoa?
 * - crítica e categorias obrigatórias ignoram a preferência;
 * - senão vale a escolha gravada, ou o padrão da categoria.
 */
export function isDeliverable(
  input: { category: ClientCategory; critical: boolean },
  preference: boolean | undefined,
): boolean {
  if (input.critical || ALWAYS_ON.includes(input.category)) return true;
  return preference ?? defaultEnabled(input.category);
}

/** `lf:<userId>` (Flow) ou `lp:<id>` (LegisPro). */
export const SUBJECT_PATTERN = /^(lf|lp):[A-Za-z0-9_-]{1,64}$/;

export interface ClientNotificationDTO {
  id: string;
  category: ClientCategory;
  critical: boolean;
  priority: number;
  title: string;
  body: string;
  href: string | null;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
}
