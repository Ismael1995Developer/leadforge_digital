/**
 * Formatação de texto/números pro PDF do Planejamento Editorial — pura, sem
 * `pdf-lib` nem Prisma. Existe pra centralizar a única fonte de verdade das
 * contagens de conteúdo (sempre calculadas de `plan.items`, nunca lidas de
 * `plan.strategicSummary`, que é uma string congelada no momento da geração
 * e pode ficar desatualizada depois de edições no preview) e pra manter o
 * texto voltado ao cliente livre de jargão interno ("sem IA", contagem sem
 * pluralização etc.).
 */

import { slugify } from "./seasonal-relevance";
import { monthLabel } from "@backend/lib/campanhas/constants";
import { PLAN_ITEM_STATUS_LABELS } from "./types";
import type { EditorialPlanDTO, EditorialPlanItemDTO } from "./types";

/** "1 post" / "2 posts" — nunca "1 posts". */
export function pluralizePt(
  n: number,
  singular: string,
  plural: string,
): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export interface ContentCounts {
  posts: number;
  carousels: number;
  reels: number;
  stories: number;
  total: number;
  postsLabel: string;
  carouselsLabel: string;
  reelsLabel: string;
  storiesLabel: string;
  /** "4 posts, 2 carrosséis, 2 Reels e 6 Stories" */
  summaryLine: string;
}

/** Única fonte de verdade das contagens exibidas no PDF — sempre a partir de `plan.items`. */
export function formatContentCounts(
  items: EditorialPlanItemDTO[],
): ContentCounts {
  const posts = items.filter((i) => i.format === "POST_FEED").length;
  const carousels = items.filter((i) => i.format === "CARROSSEL").length;
  const reels = items.filter((i) => i.format === "REELS").length;
  const stories = items.filter((i) => i.format === "STORY").length;

  const postsLabel = pluralizePt(posts, "post", "posts");
  const carouselsLabel = pluralizePt(carousels, "carrossel", "carrosséis");
  const reelsLabel = pluralizePt(reels, "Reel", "Reels");
  const storiesLabel = pluralizePt(stories, "Story", "Stories");

  const parts = [postsLabel, carouselsLabel, reelsLabel];
  const summaryLine = `${parts.join(", ")} e ${storiesLabel}`;

  return {
    posts,
    carousels,
    reels,
    stories,
    total: posts + carousels + reels + stories,
    postsLabel,
    carouselsLabel,
    reelsLabel,
    storiesLabel,
    summaryLine,
  };
}

interface NarrativeClientInfo {
  companyName: string;
}

/**
 * Narrativa do "Resumo estratégico" — montada a partir de dados estruturados
 * do plano (nunca de `plan.strategicSummary` bruto, que é um campo de uso
 * interno e pode conter texto como "montado por regras (sem IA)" e contagens
 * cruas sem pluralização — ver `manual-engine.ts`).
 */
export function buildStrategicNarrative(
  plan: Pick<EditorialPlanDTO, "year" | "month" | "items">,
  client: NarrativeClientInfo,
): string {
  const period = `${monthLabel(plan.month)} de ${plan.year}`;
  const counts = formatContentCounts(plan.items);
  const objective = plan.items.find((i) => i.objective)?.objective;

  let text = `Planejamento editorial de ${client.companyName} para ${period}: ${counts.summaryLine} (${counts.total} conteúdo${counts.total === 1 ? "" : "s"} no total).`;
  if (objective) {
    text += ` Objetivo principal: ${objective}.`;
  }
  return text;
}

export interface PdfField {
  label: string;
  value: string;
}

/**
 * Campos exibidos na seção "Conteúdos planejados" por item, de acordo com o
 * nível de detalhe — pura e testável, pra provar que resumido e detalhado
 * realmente geram saídas diferentes sem precisar fazer parsing do PDF
 * renderizado. Resumido: só canal e objetivo (data/formato/título já vão no
 * cabeçalho do item). Detalhado: todos os campos disponíveis no DTO.
 */
export function buildContentDescriptionFields(
  item: EditorialPlanItemDTO,
  detailLevel: "resumido" | "detalhado",
): PdfField[] {
  const fields: PdfField[] = [{ label: "Canal", value: item.channel }];
  if (item.objective) fields.push({ label: "Objetivo", value: item.objective });

  if (detailLevel === "detalhado") {
    fields.push({ label: "Pilar", value: item.pillar });
    if (item.summary) fields.push({ label: "Descrição", value: item.summary });
    if (item.captionIdea)
      fields.push({ label: "Legenda", value: item.captionIdea });
    if (item.cta) fields.push({ label: "Chamada para ação", value: item.cta });
    if (item.hashtags.length) {
      fields.push({
        label: "Hashtags",
        value: item.hashtags.map((h) => `#${h}`).join(" "),
      });
    }
    if (item.visualDirection)
      fields.push({ label: "Orientação visual", value: item.visualDirection });
    if (item.assigneeName)
      fields.push({ label: "Responsável", value: item.assigneeName });
    fields.push({
      label: "Status",
      value: PLAN_ITEM_STATUS_LABELS[item.status],
    });
    if (item.seasonalDateName) {
      fields.push({
        label: "Data sazonal",
        value: `${item.seasonalDateName}${item.isContracted ? "" : " (extra, fora da quota contratada)"}`,
      });
    }
  }

  return fields;
}

/** `planejamento-editorial-{slug-cliente}-{mes}-{ano}-v{versao}.pdf` */
export function buildPlanDocumentFileName(input: {
  clientName: string;
  year: number;
  month: number;
  version: number;
}): string {
  const slug = slugify(input.clientName) || "cliente";
  const month = String(input.month).padStart(2, "0");
  return `planejamento-editorial-${slug}-${month}-${input.year}-v${input.version}.pdf`;
}
