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

/**
 * Módulos do Legispro (`erp_juridico`) na ordem da tela. Os nomes são os do
 * catálogo (`bootstrap.ts`). Feature-032.1: sem estes mapas a oferta pública do
 * Legispro saía com a chave crua (`jur.processos`) e sem os limites.
 */
export const ERP_MODULES: { key: string; label: string; planned?: boolean }[] =
  [
    { key: "jur.essencial", label: "Essencial" },
    { key: "jur.processos", label: "Processos" },
    { key: "jur.documentos", label: "Documentos" },
    { key: "jur.financeiro", label: "Financeiro e honorários" },
    // Feature-043: Plus/Premium; no Basic, extra.
    { key: "jur.sij", label: "Publicações SIJ (tribunais)" },
  ];

/** Métricas que o cliente do Legispro vê (limites do plano). */
export const ERP_METRICS: Record<
  string,
  { label: string; unit: string | null }
> = {
  users: { label: "Usuários", unit: null },
  activeProcesses: { label: "Processos ativos", unit: null },
  storageGb: { label: "Armazenamento", unit: "GB" },
  // Feature-042: só por extra (o plano já inclui 1 OAB, fixo na ponte).
  djenOabs: { label: "OABs monitoradas (DJEN)", unit: null },
  // Feature-063: monitoramento jurídico (SIJ), contado por OAB e por meses.
  sijOabs: { label: "OABs no monitoramento jurídico", unit: null },
  sijRetroMonths: { label: "Retroativo do monitoramento", unit: "meses" },
};

/** Rótulos de módulo e de métrica visíveis ao cliente de cada produto. */
export interface ProductCatalogLabels {
  modules: { key: string; label: string; planned?: boolean }[];
  metrics: Record<string, { label: string; unit: string | null }>;
}

export function catalogLabelsFor(productKey: string): ProductCatalogLabels {
  return productKey === "erp_juridico"
    ? { modules: ERP_MODULES, metrics: ERP_METRICS }
    : { modules: FLOW_MODULES, metrics: FLOW_METRICS };
}

/** Rótulos para a equipe da agência: todas as métricas do catálogo. */
export const ADMIN_METRIC_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(FLOW_METRICS).map(([key, meta]) => [key, meta.label]),
  ),
  activeProcesses: "Processos ativos",
  djenOabs: "OABs monitoradas (DJEN)",
  storageGb: "Armazenamento (GB)",
  sijOabs: "OABs no monitoramento jurídico",
  sijRetroMonths: "Retroativo do monitoramento (meses)",
  automations: "Automações",
  whatsappConnections: "Conexões de WhatsApp",
  messages: "Mensagens",
  aiCents: "IA (centavos)",
};

export function moduleLabel(key: string): string {
  return (
    FLOW_MODULES.find((m) => m.key === key)?.label ??
    ERP_MODULES.find((m) => m.key === key)?.label ??
    key
  );
}

/** Singular dos rótulos de métrica (Feature-033.B4): "+1 Usuário", "+50 Usuários". */
const METRIC_SINGULAR: Record<string, string> = {
  Usuários: "Usuário",
  Membros: "Membro",
  "Processos ativos": "Processo ativo",
  "Processos monitorados": "Processo monitorado",
  "OABs monitoradas (DJEN)": "OAB monitorada (DJEN)",
  "OABs no monitoramento jurídico": "OAB no monitoramento jurídico",
};

export function metricAmountLabel(label: string, amount: number): string {
  return amount === 1 ? (METRIC_SINGULAR[label] ?? label) : label;
}

export function metricLabel(key: string): string {
  return ADMIN_METRIC_LABELS[key] ?? key;
}

/**
 * Texto do que um recurso extra soma ("+5 GB de armazenamento", "+1 Usuário").
 * A unidade vem do catálogo (`unit`), nunca do rótulo livre do extra.
 */
export function addonAmountText(
  metric: string,
  amount: number,
  meta: { label: string; unit: string | null } | undefined,
): string {
  const label = meta?.label ?? metricLabel(metric);
  if (meta?.unit) return `+${amount} ${meta.unit} de ${label.toLowerCase()}`;
  return `+${amount} ${metricAmountLabel(label, amount)}`;
}

/** Recurso (família) a que um texto ou uma métrica se refere; `null` se nenhum. */
function resourceFamily(text: string): string | null {
  const t = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  // Processo CADASTRADO não é processo MONITORADO. O produto não tem cota de
  // processo monitorado (o monitoramento se conta por OAB): nome que promete
  // isso não combina com nenhuma métrica.
  if (/process/.test(t) && /monitor/.test(t)) return "monitoredProcesses";
  if (/retroativ/.test(t)) return "retro";
  if (/\boab/.test(t)) return "oab";
  if (/armazen|\bgb\b|\bmb\b|espaco/.test(t)) return "storage";
  if (/usuari|membro/.test(t)) return "users";
  if (/process/.test(t)) return "processes";
  return null;
}

const METRIC_FAMILY: Record<string, string> = {
  users: "users",
  activeProcesses: "processes",
  openDeals: "deals",
  storageGb: "storage",
  storageMb: "storage",
  djenOabs: "oab",
  sijOabs: "oab",
  sijRetroMonths: "retro",
};

/**
 * Extra cujo nome fala de um recurso e cuja métrica soma outro (ex.: nome
 * "Processos adicionais" somando Usuários). Descrição e unidade se corrigem na
 * ORIGEM: o catálogo não publica extra contraditório. Puro.
 */
export function addonLabelMetricConflict(
  label: string | undefined,
  metric: string | undefined,
): boolean {
  if (!label || !metric) return false;
  const fromLabel = resourceFamily(label);
  const fromMetric = METRIC_FAMILY[metric];
  return (
    fromLabel !== null && fromMetric !== undefined && fromLabel !== fromMetric
  );
}
