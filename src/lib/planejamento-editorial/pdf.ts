/**
 * Exportação do planejamento em PDF pro cliente. `selectPdfSections` é pura
 * (testável isoladamente); `generateEditorialPlanPdf` desenha o PDF com
 * `pdf-lib`, mesmo padrão de paginação/quebra de `src/lib/projetos/pdf.ts`.
 * Nunca inclui custo interno, prompt, token ou dado de outro cliente — só lê
 * dos DTOs (`EditorialPlanDTO`/`EditorialPlanItemDTO`), que não carregam isso.
 */

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { monthLabel } from "@/lib/campanhas/constants";
import { FORMAT_LABELS, PLAN_ITEM_STATUS_LABELS } from "./types";
import type { EditorialPlanDTO, EditorialPlanItemDTO } from "./types";
import type { EditorialPdfOptions } from "./pdf-options";

const A4 = { w: 595.28, h: 841.89 };
const ACCENT = rgb(0.02, 0.71, 0.83);
const TEXT = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.42, 0.45, 0.5);
const MARGIN = 48;

export type PdfSectionKey =
  | "cover"
  | "clientLogo"
  | "leadforgeLogo"
  | "strategicSummary"
  | "monthlyCalendar"
  | "contentDescriptions"
  | "reelScripts"
  | "storySequences"
  | "seasonalDates"
  | "approvalArea";

/**
 * Quais seções entram no PDF dadas as checkboxes marcadas — pura, sem
 * `pdf-lib`. Os roteiros de Reel/sequência de Story só entram se o plano tiver
 * ao menos um item desse formato (evita seção vazia).
 */
export function selectPdfSections(
  options: EditorialPdfOptions,
  plan: Pick<EditorialPlanDTO, "items">,
): PdfSectionKey[] {
  const hasReels = plan.items.some((i) => i.format === "REELS");
  const hasStories = plan.items.some((i) => i.format === "STORY");
  const hasSeasonal = plan.items.some((i) => Boolean(i.seasonalDateId));

  const sections: PdfSectionKey[] = [];
  if (options.includeCover) sections.push("cover");
  if (options.includeCover && options.includeClientLogo)
    sections.push("clientLogo");
  if (options.includeCover && options.includeLeadforgeLogo)
    sections.push("leadforgeLogo");
  if (options.includeStrategicSummary) sections.push("strategicSummary");
  if (options.includeMonthlyCalendar) sections.push("monthlyCalendar");
  if (options.includeContentDescriptions) sections.push("contentDescriptions");
  if (options.includeReelScripts && hasReels) sections.push("reelScripts");
  if (options.includeStorySequences && hasStories)
    sections.push("storySequences");
  if (options.includeSeasonalDates && hasSeasonal)
    sections.push("seasonalDates");
  if (options.includeApprovalArea) sections.push("approvalArea");
  return sections;
}

class Writer {
  pdf!: PDFDocument;
  page!: PDFPage;
  y = 0;

  constructor(
    public regular: PDFFont,
    public bold: PDFFont,
  ) {}

  static async create(): Promise<Writer> {
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const w = new Writer(regular, bold);
    w.pdf = pdf;
    w.newPage();
    return w;
  }

  newPage(): void {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - MARGIN;
  }

  ensure(space: number): void {
    if (this.y - space < MARGIN) this.newPage();
  }

  private wrap(
    text: string,
    font: PDFFont,
    size: number,
    maxW: number,
  ): string[] {
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = "";
    for (const word of words) {
      const test = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) > maxW && cur) {
        lines.push(cur);
        cur = word;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  }

  title(text: string, size = 20): void {
    this.ensure(size * 1.5 + 8);
    this.page.drawText(text, {
      x: MARGIN,
      y: this.y,
      size,
      font: this.bold,
      color: TEXT,
    });
    this.y -= size * 1.5;
  }

  section(text: string): void {
    this.ensure(24);
    this.y -= 4;
    this.page.drawText(text.toUpperCase(), {
      x: MARGIN,
      y: this.y,
      size: 10,
      font: this.bold,
      color: ACCENT,
    });
    this.y -= 4;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4.w - MARGIN, y: this.y },
      thickness: 0.5,
      color: ACCENT,
    });
    this.y -= 14;
  }

  paragraph(text: string, size = 9, lineH = 13): void {
    const maxW = A4.w - MARGIN * 2;
    const lines = this.wrap(text, this.regular, size, maxW);
    for (const line of lines) {
      this.ensure(lineH);
      this.page.drawText(line, {
        x: MARGIN,
        y: this.y,
        size,
        font: this.regular,
        color: TEXT,
      });
      this.y -= lineH;
    }
  }

  field(label: string, value: string): void {
    const labelW = 140;
    const maxW = A4.w - MARGIN * 2 - labelW;
    const lines = this.wrap(value || "—", this.regular, 9, maxW);
    this.ensure(lines.length * 13 + 2);
    this.page.drawText(label, {
      x: MARGIN,
      y: this.y,
      size: 9,
      font: this.bold,
      color: MUTED,
    });
    lines.forEach((ln, i) => {
      this.page.drawText(ln, {
        x: MARGIN + labelW,
        y: this.y - i * 13,
        size: 9,
        font: this.regular,
        color: TEXT,
      });
    });
    this.y -= lines.length * 13 + 4;
  }

  spacer(h = 8): void {
    this.y -= h;
  }
}

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function itemHeading(item: EditorialPlanItemDTO): string {
  const parts = [
    formatDate(item.date),
    item.time,
    FORMAT_LABELS[item.format],
    item.title,
  ];
  return parts.filter(Boolean).join(" · ");
}

interface ClientInfo {
  companyName: string;
  segment?: string | null;
}

/**
 * Gera o PDF do planejamento pro cliente. `detailLevel: "resumido"` omite
 * legenda/direcionamento visual/notas internas por item (mantém só
 * data/formato/pilar/título) — sempre exclui custo interno, prompt, token e
 * dado de outro cliente, porque o DTO de entrada nunca carrega isso.
 */
export async function generateEditorialPlanPdf(
  plan: EditorialPlanDTO,
  options: EditorialPdfOptions,
  client: ClientInfo,
): Promise<Uint8Array> {
  const sections = selectPdfSections(options, plan);
  const w = await Writer.create();
  const periodLabel = `${monthLabel(plan.month)} de ${plan.year}`;

  if (sections.includes("cover")) {
    w.spacer(120);
    w.title("Planejamento Editorial", 26);
    w.spacer(6);
    w.page.drawText(client.companyName, {
      x: MARGIN,
      y: w.y,
      size: 16,
      font: w.regular,
      color: MUTED,
    });
    w.y -= 24;
    w.page.drawText(periodLabel, {
      x: MARGIN,
      y: w.y,
      size: 12,
      font: w.regular,
      color: MUTED,
    });
    w.newPage();
  } else {
    w.title(`Planejamento Editorial — ${periodLabel}`);
    w.field("Cliente", client.companyName);
  }

  if (sections.includes("strategicSummary") && plan.strategicSummary) {
    w.section("Resumo estratégico");
    w.paragraph(plan.strategicSummary);
    w.spacer(6);
  }

  const counts = {
    posts: plan.items.filter((i) => i.format === "POST_FEED").length,
    carousels: plan.items.filter((i) => i.format === "CARROSSEL").length,
    reels: plan.items.filter((i) => i.format === "REELS").length,
    stories: plan.items.filter((i) => i.format === "STORY").length,
  };
  w.section("Resumo do mês");
  w.field("Posts (feed)", String(counts.posts));
  w.field("Carrosséis", String(counts.carousels));
  w.field("Reels", String(counts.reels));
  w.field("Stories", String(counts.stories));
  w.spacer(6);

  if (sections.includes("monthlyCalendar")) {
    w.section("Calendário do mês");
    const byDate = [...plan.items].sort((a, b) => a.date.localeCompare(b.date));
    for (const item of byDate) {
      w.ensure(13);
      w.page.drawText(
        `${formatDate(item.date)}  ${FORMAT_LABELS[item.format]} — ${item.title}`,
        {
          x: MARGIN,
          y: w.y,
          size: 9,
          font: w.regular,
          color: TEXT,
        },
      );
      w.y -= 13;
    }
    w.spacer(6);
  }

  if (sections.includes("contentDescriptions")) {
    w.section("Conteúdos planejados");
    const detailed = options.detailLevel === "detalhado";
    for (const item of plan.items) {
      w.spacer(4);
      w.ensure(16);
      w.page.drawText(itemHeading(item), {
        x: MARGIN,
        y: w.y,
        size: 10,
        font: w.bold,
        color: TEXT,
      });
      w.y -= 14;
      w.field("Canal / Pilar", `${item.channel} · ${item.pillar}`);
      if (detailed && item.summary) w.field("Resumo", item.summary);
      if (detailed && item.captionIdea)
        w.field("Ideia de legenda", item.captionIdea);
      if (item.cta) w.field("Chamada para ação", item.cta);
      if (detailed && item.visualDirection)
        w.field("Direcionamento visual", item.visualDirection);
      if (item.hashtags.length)
        w.field("Hashtags", item.hashtags.map((h) => `#${h}`).join(" "));
      if (item.seasonalDateName) {
        w.field(
          "Data sazonal",
          `${item.seasonalDateName}${item.isContracted ? "" : " (extra, fora da quota contratada)"}`,
        );
      }
      w.field("Status", PLAN_ITEM_STATUS_LABELS[item.status]);
    }
    w.spacer(6);
  }

  if (sections.includes("reelScripts")) {
    w.section("Roteiros de Reels");
    for (const item of plan.items.filter((i) => i.format === "REELS")) {
      w.spacer(4);
      w.ensure(16);
      w.page.drawText(itemHeading(item), {
        x: MARGIN,
        y: w.y,
        size: 10,
        font: w.bold,
        color: TEXT,
      });
      w.y -= 14;
      if (item.reelHook) w.field("Gancho inicial", item.reelHook);
      if (item.reelStructure) w.field("Estrutura", item.reelStructure);
      if (item.reelScenes?.length) {
        w.field(
          "Cenas",
          item.reelScenes
            .map(
              (s) =>
                `${s.order + 1}. ${s.description}${s.durationSeconds ? ` (${s.durationSeconds}s)` : ""}`,
            )
            .join(" | "),
        );
      }
      if (item.reelDurationSeconds)
        w.field("Duração estimada", `${item.reelDurationSeconds}s`);
      if (item.reelCta) w.field("Chamada para ação", item.reelCta);
    }
    w.spacer(6);
  }

  if (sections.includes("storySequences")) {
    w.section("Sequências de Stories");
    for (const item of plan.items.filter((i) => i.format === "STORY")) {
      w.spacer(4);
      w.ensure(16);
      w.page.drawText(itemHeading(item), {
        x: MARGIN,
        y: w.y,
        size: 10,
        font: w.bold,
        color: TEXT,
      });
      w.y -= 14;
      if (item.storyFrameCount) w.field("Telas", String(item.storyFrameCount));
      for (const frame of item.storyFrames ?? []) {
        w.field(
          `Tela ${frame.frame}`,
          frame.interaction
            ? `${frame.content} (${frame.interaction})`
            : frame.content,
        );
      }
    }
    w.spacer(6);
  }

  if (sections.includes("seasonalDates")) {
    w.section("Datas sazonais utilizadas");
    const seasonal = plan.items.filter((i) => i.seasonalDateName);
    for (const item of seasonal) {
      w.field(
        item.seasonalDateName ?? "",
        `${formatDate(item.date)} — ${item.title}`,
      );
    }
    w.spacer(6);
  }

  if (sections.includes("approvalArea")) {
    w.newPage();
    w.section("Aprovação");
    w.paragraph(
      "Este planejamento foi preparado pela LeadForge e está sujeito à aprovação do cliente antes da produção das artes.",
    );
    w.spacer(30);
    w.field("Aprovado por", "_______________________________");
    w.field("Data", "____/____/______");
  }

  const gen = new Date().toLocaleString("pt-BR");
  w.page.drawText(`Gerado em ${gen}`, {
    x: MARGIN,
    y: MARGIN - 16,
    size: 7,
    font: w.regular,
    color: MUTED,
  });

  return w.pdf.save();
}
