/**
 * Rótulos do SaaS num só lugar (Feature-019.3). Módulo puro: sem banco, usado
 * pela tela `/flow` (via `saas-quota/account.ts`) e pela Gestão SaaS.
 *
 * O pacote `free` aparece como "Basic" só no nome exibido (decisão G-6 da
 * Feature-019): a chave interna, o snapshot e os dados gravados não mudam.
 */

import type { SaasPackageCode } from "./types";

export const SAAS_PACKAGE_LABEL: Record<SaasPackageCode, string> = {
  free: "Basic",
  plus: "Plus",
  premium: "Premium",
};

/** Módulos do Flow na ordem da tela. `planned` = fora do escopo do ciclo (D40). */
export const FLOW_MODULES: { key: string; label: string; planned?: boolean }[] =
  [
    { key: "flow.crm", label: "CRM, equipe e arquivos" },
    { key: "flow.projetos", label: "Tarefas" },
    { key: "flow.analytics", label: "Relatórios", planned: true },
    { key: "flow.whatsapp", label: "WhatsApp", planned: true },
    { key: "flow.automacao", label: "Automações", planned: true },
  ];

/**
 * Métricas que o CLIENTE vê em `/flow` (medidas no servidor). Métrica fora
 * desta lista não aparece para ele.
 */
export const FLOW_METRICS: Record<
  string,
  { label: string; unit: string | null }
> = {
  openDeals: { label: "Negócios abertos", unit: null },
  users: { label: "Membros", unit: null },
  storageMb: { label: "Armazenamento", unit: "MB" },
};

/** Rótulos para a equipe da agência: todas as métricas do catálogo. */
export const ADMIN_METRIC_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(FLOW_METRICS).map(([key, meta]) => [key, meta.label]),
  ),
  automations: "Automações",
  whatsappConnections: "Conexões de WhatsApp",
  messages: "Mensagens",
  aiCents: "IA (centavos)",
};

export function moduleLabel(key: string): string {
  return FLOW_MODULES.find((m) => m.key === key)?.label ?? key;
}

export function metricLabel(key: string): string {
  return ADMIN_METRIC_LABELS[key] ?? key;
}
