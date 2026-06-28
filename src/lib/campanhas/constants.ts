/**
 * Constantes do módulo de Gestão de Tráfego / Campanhas (espaço marketing).
 * Espelham as listas da "Aba Oculta" da planilha de Controle Diário.
 * Seguro para client e server.
 */

export type AdPlatform = "FACEBOOK" | "GOOGLE";

export const AD_PLATFORMS: { value: AdPlatform; label: string }[] = [
  { value: "FACEBOOK", label: "Facebook / Instagram" },
  { value: "GOOGLE", label: "Google Ads" },
];

export const AD_PLATFORM_LABELS: Record<AdPlatform, string> = {
  FACEBOOK: "Facebook / Instagram",
  GOOGLE: "Google Ads",
};

/** Tipos de campanha do Facebook (objetivo da campanha). */
export const FACEBOOK_CAMPAIGN_TYPES = [
  "Reconhecimento da marca",
  "Alcance",
  "Tráfego",
  "Engajamento",
  "Aplicativo",
  "Videoview",
  "Lead",
  "Mensagens",
  "Conversões",
  "Catálogo",
  "Tráfego Local",
];

/** Tipos de campanha do Google Ads. */
export const GOOGLE_CAMPAIGN_TYPES = [
  "Pesquisa (Search)",
  "Display",
  "Shopping",
  "Vídeo (YouTube)",
  "Performance Max",
  "Demand Gen",
  "App",
  "Local",
];

/** Distribuição do orçamento no Facebook (campo "Distribuição"). */
export const FACEBOOK_DISTRIBUTIONS = ["ABO", "CBO"];

/** Objetivos do Google (campo "Objetivo"). */
export const GOOGLE_OBJECTIVES = [
  "Conversão",
  "Tráfego",
  "Leads",
  "Reconhecimento",
  "Mensagem",
  "Video View",
];

/** Posicionamentos do Google (referência da planilha). */
export const GOOGLE_PLACEMENTS = [
  "Display",
  "YouTube",
  "Search",
  "Gmail",
  "Shopping",
];

/** KPI principal acompanhado na campanha. */
export const KPI_OPTIONS = [
  "CPC",
  "CPM",
  "CTR",
  "Cliques",
  "Leads",
  "Ligações",
  "CPA",
  "ROAS",
];

/** Etapa do funil (referência da planilha: TOFu/MOFu/BOFu). */
export const FUNNEL_STAGES: { value: string; label: string }[] = [
  { value: "TOFU", label: "Topo de funil (TOFu)" },
  { value: "MOFU", label: "Meio de funil (MOFu)" },
  { value: "BOFU", label: "Fundo de funil (BOFu)" },
];

export const FUNNEL_STAGE_LABELS: Record<string, string> = Object.fromEntries(
  FUNNEL_STAGES.map((s) => [s.value, s.label]),
);

/** Meses (1..12) — usado no seletor de período. */
export const MONTHS: { value: number; label: string }[] = [
  { value: 1, label: "Janeiro" },
  { value: 2, label: "Fevereiro" },
  { value: 3, label: "Março" },
  { value: 4, label: "Abril" },
  { value: 5, label: "Maio" },
  { value: 6, label: "Junho" },
  { value: 7, label: "Julho" },
  { value: 8, label: "Agosto" },
  { value: 9, label: "Setembro" },
  { value: 10, label: "Outubro" },
  { value: 11, label: "Novembro" },
  { value: 12, label: "Dezembro" },
];

export function monthLabel(month: number): string {
  return MONTHS.find((m) => m.value === month)?.label ?? String(month);
}

/** Tipos de campanha conforme a plataforma. */
export function campaignTypesFor(platform: AdPlatform): string[] {
  return platform === "FACEBOOK"
    ? FACEBOOK_CAMPAIGN_TYPES
    : GOOGLE_CAMPAIGN_TYPES;
}

/** Opções do campo "objetivo/distribuição" conforme a plataforma. */
export function objectiveOptionsFor(platform: AdPlatform): string[] {
  return platform === "FACEBOOK" ? FACEBOOK_DISTRIBUTIONS : GOOGLE_OBJECTIVES;
}

/** Rótulo do campo "objetivo/distribuição" conforme a plataforma. */
export function objectiveLabelFor(platform: AdPlatform): string {
  return platform === "FACEBOOK" ? "Distribuição" : "Objetivo";
}

/** Número de dias do mês/ano (para a grade do diário). */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}
