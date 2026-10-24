/**
 * Filtro de relevância das datas comemorativas (Etapa 4 do wizard). Pura —
 * sem I/O — recebe a lista já calculada por
 * `calendario-editorial/datas-comemorativas.ts` e o perfil do cliente, e
 * devolve os três grupos (recomendadas/opcionais/ignoradas). NUNCA marca uma
 * data como "usar" sozinha — grupo é só uma sugestão de destaque visual, a
 * ação de fato (`SeasonalDateAction`) é sempre escolhida pelo usuário.
 */

import type { DataComemorativa } from "@backend/lib/calendario-editorial/datas-comemorativas";
import type { SeasonalDateCandidate, SeasonalDateGroup } from "./types";

export interface ClientSeasonalProfile {
  segment?: string | null;
  region?: string | null; // cidade/estado do wizard (Etapa 2) — sobrepõe city/state do cadastro se preenchido
  city?: string | null;
  state?: string | null;
  targetAudience?: string | null;
  priorityProduct?: string | null;
  objective?: string | null;
}

/** Datas universais (feriados nacionais/comerciais) sempre relevantes, pouco importa o segmento. */
const UNIVERSAL_KEYWORDS = [
  "natal",
  "black friday",
  "réveillon",
  "confraternização",
  "dia do cliente",
  "dia do consumidor",
  "dia das mães",
  "dia dos pais",
  "dia dos namorados",
];

/** Palavras-chave por segmento — presença no nome da data soma pontos de relevância. */
const SEGMENT_KEYWORDS: Record<string, string[]> = {
  beleza: ["mulher", "dia das mães", "namorados", "black friday"],
  moda: ["mulher", "namorados", "black friday", "natal"],
  advocacia: ["consumidor", "trabalho"],
  petshop: ["animais", "bichos"],
  gastronomia: ["são joão", "junina", "namorados", "natal", "páscoa"],
  educacao: ["professor", "crianças", "estudante"],
  saude: ["saúde", "mulher"],
  imobiliaria: ["consumidor"],
};

/** `slugify` simples e estável — sem dependência externa, mesmo tratamento em toda a base (remove acento/pontuação, minúsculo, hífen). */
export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // remove acentos (marcas de combinação)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Chave sintética estável pra vincular um item a uma data comemorativa (que não tem id de banco). */
export function buildSeasonalDateKey(date: string, nome: string): string {
  return `${date}:${slugify(nome)}`;
}

/** Pontuação de relevância (0-3) — quanto maior, mais provável de virar "recomendada". */
export function scoreSeasonalRelevance(
  data: DataComemorativa,
  profile: ClientSeasonalProfile,
): number {
  const nomeLower = data.nome.toLowerCase();
  let score = 0;

  if (UNIVERSAL_KEYWORDS.some((kw) => nomeLower.includes(kw))) score += 2;

  const segment = profile.segment?.toLowerCase().trim();
  if (segment) {
    const keywords = Object.entries(SEGMENT_KEYWORDS).find(([key]) =>
      segment.includes(key),
    )?.[1];
    if (keywords?.some((kw) => nomeLower.includes(kw))) score += 2;
  }

  const audienceOrProduct =
    `${profile.targetAudience ?? ""} ${profile.priorityProduct ?? ""} ${profile.objective ?? ""}`
      .toLowerCase()
      .trim();
  if (audienceOrProduct) {
    const words = nomeLower.split(/\s+/).filter((w) => w.length > 3);
    if (words.some((w) => audienceOrProduct.includes(w))) score += 1;
  }

  return score;
}

function groupFromScore(score: number): SeasonalDateGroup {
  if (score >= 2) return "recomendada";
  if (score >= 1) return "opcional";
  return "ignorada";
}

/**
 * Agrupa as datas do mês em recomendadas/opcionais/ignoradas conforme a
 * relevância pro perfil do cliente. Nunca devolve tudo como "recomendada" —
 * datas sem nenhuma correspondência de segmento/público/produto ficam em
 * "ignorada" por padrão (o usuário ainda pode escolher usá-las manualmente).
 */
export function groupSeasonalDates(
  dates: DataComemorativa[],
  profile: ClientSeasonalProfile,
): Record<SeasonalDateGroup, SeasonalDateCandidate[]> {
  const result: Record<SeasonalDateGroup, SeasonalDateCandidate[]> = {
    recomendada: [],
    opcional: [],
    ignorada: [],
  };

  for (const data of dates) {
    const group = groupFromScore(scoreSeasonalRelevance(data, profile));
    result[group].push({
      id: buildSeasonalDateKey(data.date, data.nome),
      date: data.date,
      nome: data.nome,
      group,
    });
  }

  return result;
}
