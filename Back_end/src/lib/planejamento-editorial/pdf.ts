/**
 * Exportação do planejamento em PDF pro cliente. `selectPdfSections` é pura
 * (testável isoladamente); `generateEditorialPlanPdf` desenha o PDF com
 * `pdf-lib` + `@pdf-lib/fontkit` (fonte Montserrat incorporada de verdade —
 * ver `loadFonts`), mesmo padrão de paginação/quebra de
 * `Back_end/src/lib/projetos/pdf.ts`. Nunca inclui custo interno, prompt, token ou
 * dado de outro cliente — só lê dos DTOs (`EditorialPlanDTO`/
 * `EditorialPlanItemDTO`) e do texto estruturado montado por `pdf-format.ts`
 * (nunca de `plan.strategicSummary` bruto, que é um campo de uso interno).
 *
 * Bytes de logo (LeadForge/cliente) e a versão do documento chegam de fora
 * via `meta` — este arquivo não importa Prisma, então continua testável com
 * bytes fake (ver `pdf-assets.ts` pra resolução real a partir do banco).
 */

import path from "node:path";
import { readFile } from "node:fs/promises";
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { monthLabel } from "@backend/lib/campanhas/constants";
import {
  FORMAT_LABELS,
  type EditorialPlanDTO,
  type EditorialPlanItemDTO,
  type EditorialPlanItemFormat,
  type EditorialPlanStatus,
  type StoryInteraction,
} from "./types";
import type { EditorialPdfOptions } from "./pdf-options";
import type { ResolvedPdfLogos } from "./pdf-assets";
import {
  formatContentCounts,
  buildStrategicNarrative,
  buildContentDescriptionFields,
  pluralizePt,
} from "./pdf-format";

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 48;

// Faixas reservadas pra cabeçalho/rodapé (carimbados no final, ver `stampHeaderFooter`)
// — o conteúdo nunca desenha nelas.
const HEADER_TEXT_Y = A4.h - 40;
const HEADER_LINE_Y = A4.h - 48;
const CONTENT_TOP = A4.h - 70;
const FOOTER_TEXT_Y = 30;
const CONTENT_BOTTOM = 56;

const PALETTE = {
  cyan: rgb(0x00 / 255, 0xb8 / 255, 0xd9 / 255),
  navy: rgb(0x12 / 255, 0x3a / 255, 0x63 / 255),
  navyLight: rgb(0x25 / 255, 0x63 / 255, 0xeb / 255),
  orange: rgb(0xff / 255, 0x7a / 255, 0x1a / 255),
  teal: rgb(0x14 / 255, 0xb8 / 255, 0xa6 / 255),
  text: rgb(0.1, 0.12, 0.16),
  muted: rgb(0.42, 0.45, 0.5),
  border: rgb(0.85, 0.87, 0.9),
  white: rgb(1, 1, 1),
  coverMuted: rgb(0.72, 0.78, 0.87),
};

const FORMAT_COLOR: Record<EditorialPlanItemFormat, ReturnType<typeof rgb>> = {
  POST_FEED: PALETTE.cyan,
  CARROSSEL: PALETTE.navyLight,
  REELS: PALETTE.orange,
  STORY: PALETTE.teal,
};

const PLAN_STATUS_LABELS: Record<EditorialPlanStatus, string> = {
  ATUAL: "Vigente",
  HISTORICO: "Histórico",
};

const STORY_INTERACTION_LABELS: Record<
  Exclude<StoryInteraction, null>,
  string
> = {
  poll: "Enquete",
  question: "Caixa de perguntas",
  link: "Link",
};

// ---------------------------------------------------------------------------
// Seleção de seções
// ---------------------------------------------------------------------------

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

export interface PdfSectionState {
  key: PdfSectionKey;
  /** Checkbox marcada no modal. */
  checked: boolean;
  /** Há conteúdo real pra essa seção — quando `false` com `checked: true`, o PDF mostra uma mensagem de "vazio" em vez de omitir a seção. */
  hasContent: boolean;
}

/**
 * Estado de cada seção dadas as checkboxes marcadas — pura, sem `pdf-lib`.
 * Uma seção só é totalmente omitida quando o checkbox está desligado; ligada
 * sem conteúdo, ela ainda aparece (`hasContent: false`) pra que
 * `generateEditorialPlanPdf` desenhe uma mensagem profissional em vez de
 * sumir silenciosamente.
 */
export function selectPdfSections(
  options: EditorialPdfOptions,
  plan: Pick<EditorialPlanDTO, "items">,
): PdfSectionState[] {
  const hasItems = plan.items.length > 0;
  const hasReels = plan.items.some((i) => i.format === "REELS");
  const hasStories = plan.items.some((i) => i.format === "STORY");
  const hasSeasonal = plan.items.some((i) => Boolean(i.seasonalDateId));

  return [
    { key: "cover", checked: options.includeCover, hasContent: true },
    {
      key: "clientLogo",
      checked: options.includeCover && options.includeClientLogo,
      hasContent: true,
    },
    {
      key: "leadforgeLogo",
      checked: options.includeCover && options.includeLeadforgeLogo,
      hasContent: true,
    },
    {
      key: "strategicSummary",
      checked: options.includeStrategicSummary,
      hasContent: true,
    },
    {
      key: "monthlyCalendar",
      checked: options.includeMonthlyCalendar,
      hasContent: hasItems,
    },
    {
      key: "contentDescriptions",
      checked: options.includeContentDescriptions,
      hasContent: hasItems,
    },
    {
      key: "reelScripts",
      checked: options.includeReelScripts,
      hasContent: hasReels,
    },
    {
      key: "storySequences",
      checked: options.includeStorySequences,
      hasContent: hasStories,
    },
    {
      key: "seasonalDates",
      checked: options.includeSeasonalDates,
      hasContent: hasSeasonal,
    },
    {
      key: "approvalArea",
      checked: options.includeApprovalArea,
      hasContent: true,
    },
  ];
}

function sectionOn(states: PdfSectionState[], key: PdfSectionKey): boolean {
  return states.find((s) => s.key === key)?.checked ?? false;
}

function sectionHasContent(
  states: PdfSectionState[],
  key: PdfSectionKey,
): boolean {
  return states.find((s) => s.key === key)?.hasContent ?? false;
}

// ---------------------------------------------------------------------------
// Fontes — Montserrat incorporada de verdade via fontkit (fallback: Helvetica
// padrão do pdf-lib, nunca embutida de fato — só usada se o embed falhar).
// ---------------------------------------------------------------------------

interface Fonts {
  regular: PDFFont;
  semibold: PDFFont;
  bold: PDFFont;
}

async function readMontserratWeight(weight: 400 | 600 | 700): Promise<Buffer> {
  // path.join(process.cwd(), ...) em vez de require.resolve: mesmo padrão já
  // usado em `Back_end/src/lib/uploads/storage.ts` (uploadRoot) — robusto ao bundling
  // do Next.js e não depende de resolução estática de módulo em runtime.
  const filePath = path.join(
    process.cwd(),
    "node_modules",
    "@fontsource",
    "montserrat",
    "files",
    `montserrat-latin-${weight}-normal.woff`,
  );
  return readFile(filePath);
}

async function loadFonts(pdf: PDFDocument): Promise<Fonts> {
  pdf.registerFontkit(fontkit);
  try {
    const [regularBytes, semiboldBytes, boldBytes] = await Promise.all([
      readMontserratWeight(400),
      readMontserratWeight(600),
      readMontserratWeight(700),
    ]);
    const [regular, semibold, bold] = await Promise.all([
      pdf.embedFont(regularBytes, { subset: true }),
      pdf.embedFont(semiboldBytes, { subset: true }),
      pdf.embedFont(boldBytes, { subset: true }),
    ]);
    return { regular, semibold, bold };
  } catch (err) {
    console.error(
      "[planejamento-editorial/pdf] Falha ao incorporar Montserrat — usando Helvetica padrão.",
      err,
    );
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    return { regular, semibold: bold, bold };
  }
}

// ---------------------------------------------------------------------------
// Writer — desenho sequencial com paginação/quebra automática
// ---------------------------------------------------------------------------

class Writer {
  pdf!: PDFDocument;
  page!: PDFPage;
  y = 0;

  constructor(
    public regular: PDFFont,
    public semibold: PDFFont,
    public bold: PDFFont,
  ) {}

  static async create(): Promise<Writer> {
    const pdf = await PDFDocument.create();
    const fonts = await loadFonts(pdf);
    const w = new Writer(fonts.regular, fonts.semibold, fonts.bold);
    w.pdf = pdf;
    w.newPage();
    return w;
  }

  newPage(): void {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = CONTENT_TOP;
  }

  /** Quebra a página se não sobrar espaço pro próximo elemento de altura `space`. */
  ensure(space: number): void {
    if (this.y - space < CONTENT_BOTTOM) this.newPage();
  }

  /** Reserva um bloco indivisível (ex.: grade do calendário) — decide a quebra ANTES de desenhar qualquer parte dele. */
  ensureBlock(height: number): void {
    if (this.y - height < CONTENT_BOTTOM) this.newPage();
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
      color: PALETTE.text,
    });
    this.y -= size * 1.5;
  }

  /** Título de seção — reserva espaço pro próprio título MAIS `minFollowing` de conteúdo, evitando título isolado no fim da página. */
  section(text: string, minFollowing = 28): void {
    this.ensure(24 + minFollowing);
    this.y -= 4;
    this.page.drawText(text.toUpperCase(), {
      x: MARGIN,
      y: this.y,
      size: 10,
      font: this.semibold,
      color: PALETTE.cyan,
    });
    this.y -= 4;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4.w - MARGIN, y: this.y },
      thickness: 0.5,
      color: PALETTE.cyan,
    });
    this.y -= 14;
  }

  /** Cabeçalho de um item de lista (post/reel/story) — reserva o próprio texto MAIS a primeira linha de campo seguinte. */
  itemHeading(text: string, minFollowing = 16): void {
    this.spacer(4);
    this.ensure(16 + minFollowing);
    this.page.drawText(text, {
      x: MARGIN,
      y: this.y,
      size: 10,
      font: this.semibold,
      color: PALETTE.text,
    });
    this.y -= 14;
  }

  paragraph(text: string, size = 9.5, lineH = 13.5): void {
    const maxW = A4.w - MARGIN * 2;
    const lines = this.wrap(text, this.regular, size, maxW);
    for (const line of lines) {
      this.ensure(lineH);
      this.page.drawText(line, {
        x: MARGIN,
        y: this.y,
        size,
        font: this.regular,
        color: PALETTE.text,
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
      font: this.semibold,
      color: PALETTE.muted,
    });
    lines.forEach((ln, i) => {
      this.page.drawText(ln, {
        x: MARGIN + labelW,
        y: this.y - i * 13,
        size: 9,
        font: this.regular,
        color: PALETTE.text,
      });
    });
    this.y -= lines.length * 13 + 4;
  }

  spacer(h = 8): void {
    this.y -= h;
  }
}

// ---------------------------------------------------------------------------
// Helpers de formatação
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function formatItemHeading(item: EditorialPlanItemDTO): string {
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

// ---------------------------------------------------------------------------
// Logos
// ---------------------------------------------------------------------------

const LOGO_MAX_W = 130;
const LOGO_MAX_H = 54;

async function embedLogoSafe(
  pdf: PDFDocument,
  logo: ResolvedPdfLogos["client"],
): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    return logo.mimeType === "image/png"
      ? await pdf.embedPng(logo.bytes)
      : await pdf.embedJpg(logo.bytes);
  } catch {
    // bytes corrompidos etc. — nunca derruba a geração do PDF inteiro
    return null;
  }
}

// ---------------------------------------------------------------------------
// Capa
// ---------------------------------------------------------------------------

interface CoverContext {
  client: ClientInfo;
  periodLabel: string;
  version?: number;
  showClientLogoBox: boolean;
  showLeadforgeLogoBox: boolean;
  clientLogoImage: PDFImage | null;
  leadforgeLogoImage: PDFImage | null;
}

function drawCover(w: Writer, ctx: CoverContext): void {
  const bandH = 260;
  const bandY = A4.h - bandH;

  w.page.drawRectangle({
    x: 0,
    y: bandY,
    width: A4.w,
    height: bandH,
    color: PALETTE.navy,
  });
  w.page.drawRectangle({
    x: 0,
    y: bandY - 4,
    width: A4.w,
    height: 4,
    color: PALETTE.cyan,
  });

  const logoTop = A4.h - 44;
  if (ctx.showLeadforgeLogoBox) {
    if (ctx.leadforgeLogoImage) {
      const scaled = ctx.leadforgeLogoImage.scaleToFit(LOGO_MAX_W, LOGO_MAX_H);
      w.page.drawImage(ctx.leadforgeLogoImage, {
        x: MARGIN,
        y: logoTop - scaled.height,
        width: scaled.width,
        height: scaled.height,
      });
    } else {
      w.page.drawText("LeadForge", {
        x: MARGIN,
        y: logoTop - 20,
        size: 18,
        font: w.bold,
        color: PALETTE.white,
      });
    }
  }
  if (ctx.showClientLogoBox && ctx.clientLogoImage) {
    const scaled = ctx.clientLogoImage.scaleToFit(LOGO_MAX_W, LOGO_MAX_H);
    w.page.drawImage(ctx.clientLogoImage, {
      x: A4.w - MARGIN - scaled.width,
      y: logoTop - scaled.height,
      width: scaled.width,
      height: scaled.height,
    });
  }

  w.page.drawText("Planejamento Editorial", {
    x: MARGIN,
    y: bandY + 150,
    size: 28,
    font: w.bold,
    color: PALETTE.white,
  });
  w.page.drawText(ctx.client.companyName, {
    x: MARGIN,
    y: bandY + 118,
    size: 15,
    font: w.regular,
    color: PALETTE.white,
  });
  w.page.drawText(ctx.periodLabel, {
    x: MARGIN,
    y: bandY + 96,
    size: 12,
    font: w.regular,
    color: PALETTE.coverMuted,
  });

  // Elemento gráfico discreto com as cores da marca.
  [PALETTE.cyan, PALETTE.orange, PALETTE.teal].forEach((color, i) => {
    w.page.drawCircle({ x: MARGIN + i * 14, y: bandY + 60, size: 4, color });
  });

  // "Gerado em" já é exibido no rodapé universal (todas as páginas, inclusive
  // a capa) — aqui só a versão, que é específica da capa.
  if (ctx.version) {
    w.page.drawText(`Versão ${ctx.version}`, {
      x: MARGIN,
      y: bandY - 44,
      size: 9,
      font: w.regular,
      color: PALETTE.muted,
    });
  }
}

// ---------------------------------------------------------------------------
// Calendário mensal em grade
// ---------------------------------------------------------------------------

export interface CalendarDayCell {
  date: string | null;
  day: number | null;
  items: EditorialPlanItemDTO[];
  isSeasonal: boolean;
}

const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const CALENDAR_ROW_H = 56;
const CALENDAR_HEADER_H = 16;
const CALENDAR_LEGEND_H = 26;

/** Matriz 7×N (semanas completas dom-sáb) do mês do plano — pura, testável sem `pdf-lib`. */
export function buildCalendarGrid(
  plan: Pick<EditorialPlanDTO, "year" | "month" | "items">,
): CalendarDayCell[][] {
  const { year, month, items } = plan;
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const byDate = new Map<string, EditorialPlanItemDTO[]>();
  for (const item of items) {
    const list = byDate.get(item.date) ?? [];
    list.push(item);
    byDate.set(item.date, list);
  }

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < firstWeekday; i++) {
    cells.push({ date: null, day: null, items: [], isSeasonal: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayItems = byDate.get(date) ?? [];
    cells.push({
      date,
      day,
      items: dayItems,
      isSeasonal: dayItems.some((i) => Boolean(i.seasonalDateId)),
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: null, day: null, items: [], isSeasonal: false });
  }

  const weeks: CalendarDayCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}

function calendarGridHeight(weeks: CalendarDayCell[][]): number {
  return CALENDAR_HEADER_H + weeks.length * CALENDAR_ROW_H + CALENDAR_LEGEND_H;
}

/** Desenha a grade — assume que o espaço já foi reservado via `ensureBlock` pelo chamador. */
function drawCalendarGridContent(w: Writer, weeks: CalendarDayCell[][]): void {
  const gridWidth = A4.w - 2 * MARGIN;
  const colWidth = gridWidth / 7;
  const left = MARGIN;

  WEEKDAY_LABELS.forEach((label, i) => {
    w.page.drawText(label, {
      x: left + i * colWidth + 4,
      y: w.y - 11,
      size: 8,
      font: w.semibold,
      color: PALETTE.muted,
    });
  });
  let rowTop = w.y - CALENDAR_HEADER_H;

  const MAX_CHIPS = 3;
  weeks.forEach((week) => {
    week.forEach((cell, colIdx) => {
      const x = left + colIdx * colWidth;
      const y = rowTop - CALENDAR_ROW_H;
      w.page.drawRectangle({
        x,
        y,
        width: colWidth,
        height: CALENDAR_ROW_H,
        borderColor: PALETTE.border,
        borderWidth: 0.5,
        color: cell.day ? undefined : rgb(0.97, 0.97, 0.98),
      });
      if (cell.day) {
        const hasItems = cell.items.length > 0;
        w.page.drawText(String(cell.day), {
          x: x + 4,
          y: y + CALENDAR_ROW_H - 12,
          size: 8,
          font: hasItems ? w.semibold : w.regular,
          color: hasItems ? PALETTE.text : PALETTE.muted,
        });
        if (cell.isSeasonal) {
          w.page.drawCircle({
            x: x + colWidth - 8,
            y: y + CALENDAR_ROW_H - 8,
            size: 2.5,
            color: PALETTE.orange,
          });
        }
        const shownCount =
          cell.items.length > MAX_CHIPS
            ? MAX_CHIPS - 1
            : Math.min(cell.items.length, MAX_CHIPS);
        for (let i = 0; i < shownCount; i++) {
          w.page.drawCircle({
            x: x + 8 + i * 10,
            y: y + 8,
            size: 3,
            color: FORMAT_COLOR[cell.items[i].format],
          });
        }
        if (cell.items.length > MAX_CHIPS) {
          const extra = cell.items.length - (MAX_CHIPS - 1);
          w.page.drawText(`+${extra}`, {
            x: x + 6 + shownCount * 10,
            y: y + 5,
            size: 6,
            font: w.semibold,
            color: PALETTE.muted,
          });
        }
      }
    });
    rowTop -= CALENDAR_ROW_H;
  });

  w.y = rowTop - 10;
  const legendEntries: { label: string; color: ReturnType<typeof rgb> }[] = [
    { label: FORMAT_LABELS.POST_FEED, color: FORMAT_COLOR.POST_FEED },
    { label: FORMAT_LABELS.CARROSSEL, color: FORMAT_COLOR.CARROSSEL },
    { label: FORMAT_LABELS.REELS, color: FORMAT_COLOR.REELS },
    { label: FORMAT_LABELS.STORY, color: FORMAT_COLOR.STORY },
    { label: "Data sazonal", color: PALETTE.orange },
  ];
  let lx = left;
  for (const entry of legendEntries) {
    w.page.drawCircle({ x: lx + 3, y: w.y + 3, size: 3, color: entry.color });
    w.page.drawText(entry.label, {
      x: lx + 10,
      y: w.y,
      size: 7,
      font: w.regular,
      color: PALETTE.muted,
    });
    lx += 10 + w.regular.widthOfTextAtSize(entry.label, 7) + 16;
  }
  w.y -= 16;
}

// ---------------------------------------------------------------------------
// Área de aprovação
// ---------------------------------------------------------------------------

function drawApprovalArea(w: Writer, ctx: { version?: number }): void {
  w.section("Aprovação", 260);
  w.paragraph(
    "Este planejamento foi preparado pela LeadForge e está sujeito à aprovação do cliente antes do início da produção das artes e conteúdos.",
  );
  w.spacer(16);
  w.field("Versão do planejamento", ctx.version ? String(ctx.version) : "—");
  w.field("Status", "Aguardando aprovação");
  w.spacer(34);

  const colGap = 30;
  const colW = (A4.w - 2 * MARGIN - colGap) / 2;
  const leftX = MARGIN;
  const rightX = MARGIN + colW + colGap;
  const top = w.y;

  const drawSignatureColumn = (
    x: number,
    heading: string,
    roleLabel: string,
  ) => {
    w.page.drawText(heading, {
      x,
      y: top,
      size: 9,
      font: w.semibold,
      color: PALETTE.muted,
    });
    w.page.drawLine({
      start: { x, y: top - 40 },
      end: { x: x + colW, y: top - 40 },
      thickness: 0.75,
      color: PALETTE.border,
    });
    w.page.drawText("Assinatura", {
      x,
      y: top - 52,
      size: 8,
      font: w.regular,
      color: PALETTE.muted,
    });
    w.page.drawText(`${roleLabel}: ________________________`, {
      x,
      y: top - 76,
      size: 9,
      font: w.regular,
      color: PALETTE.text,
    });
    w.page.drawText("Data: ____ / ____ / ______", {
      x,
      y: top - 96,
      size: 9,
      font: w.regular,
      color: PALETTE.text,
    });
  };

  drawSignatureColumn(leftX, "Cliente", "Nome do aprovador");
  drawSignatureColumn(rightX, "LeadForge", "Responsável");

  w.y = top - 118;
  w.field("Observações", "");
  w.page.drawLine({
    start: { x: MARGIN, y: w.y - 6 },
    end: { x: A4.w - MARGIN, y: w.y - 6 },
    thickness: 0.5,
    color: PALETTE.border,
  });
  w.page.drawLine({
    start: { x: MARGIN, y: w.y - 26 },
    end: { x: A4.w - MARGIN, y: w.y - 26 },
    thickness: 0.5,
    color: PALETTE.border,
  });
  w.y -= 42;

  w.paragraph(
    "A produção das artes e conteúdos deste planejamento só terá início após a aprovação formal do cliente.",
    8.5,
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho/rodapé/numeração — carimbados no final, quando o total de
// páginas já é conhecido.
// ---------------------------------------------------------------------------

function stampHeaderFooter(
  pdf: PDFDocument,
  fonts: Fonts,
  client: ClientInfo,
  periodLabel: string,
  coverPageIndex: number | null,
): void {
  const pages = pdf.getPages();
  const gen = new Date().toLocaleString("pt-BR");

  pages.forEach((page, i) => {
    if (i !== coverPageIndex) {
      page.drawText(client.companyName, {
        x: MARGIN,
        y: HEADER_TEXT_Y,
        size: 8,
        font: fonts.regular,
        color: PALETTE.muted,
      });
      const right = `Planejamento Editorial — ${periodLabel}`;
      const rw = fonts.regular.widthOfTextAtSize(right, 8);
      page.drawText(right, {
        x: A4.w - MARGIN - rw,
        y: HEADER_TEXT_Y,
        size: 8,
        font: fonts.regular,
        color: PALETTE.muted,
      });
      page.drawLine({
        start: { x: MARGIN, y: HEADER_LINE_Y },
        end: { x: A4.w - MARGIN, y: HEADER_LINE_Y },
        thickness: 0.5,
        color: PALETTE.border,
      });
    }

    const left = `Gerado em ${gen}`;
    page.drawText(left, {
      x: MARGIN,
      y: FOOTER_TEXT_Y,
      size: 7,
      font: fonts.regular,
      color: PALETTE.muted,
    });
    const pageLabel = `Página ${i + 1} de ${pages.length}`;
    const pw = fonts.regular.widthOfTextAtSize(pageLabel, 7);
    page.drawText(pageLabel, {
      x: A4.w - MARGIN - pw,
      y: FOOTER_TEXT_Y,
      size: 7,
      font: fonts.regular,
      color: PALETTE.muted,
    });
  });
}

// ---------------------------------------------------------------------------
// Geração principal
// ---------------------------------------------------------------------------

export interface GeneratePdfMeta {
  logos?: ResolvedPdfLogos;
  /** Número da versão do documento — calculado pela rota antes de chamar esta função (ver `computeNextDocumentVersion`). */
  version?: number;
}

/**
 * Gera o PDF do planejamento pro cliente. `detailLevel: "resumido"` mostra
 * só data/canal/formato/título/objetivo por item; `"detalhado"` mostra todos
 * os campos disponíveis no DTO. Contagens e narrativa do resumo estratégico
 * vêm sempre de `pdf-format.ts` a partir de `plan.items` — nunca de
 * `plan.strategicSummary` bruto (evita divergência de números e vazamento de
 * texto interno, ver `pdf-format.ts`).
 */
export async function generateEditorialPlanPdf(
  plan: EditorialPlanDTO,
  options: EditorialPdfOptions,
  client: ClientInfo,
  meta: GeneratePdfMeta = {},
): Promise<Uint8Array> {
  const sections = selectPdfSections(options, plan);
  const on = (key: PdfSectionKey) => sectionOn(sections, key);
  const hasContent = (key: PdfSectionKey) => sectionHasContent(sections, key);

  const w = await Writer.create();
  const periodLabel = `${monthLabel(plan.month)} de ${plan.year}`;

  const clientLogoImage = on("clientLogo")
    ? await embedLogoSafe(w.pdf, meta.logos?.client ?? null)
    : null;
  const leadforgeLogoImage = on("leadforgeLogo")
    ? await embedLogoSafe(w.pdf, meta.logos?.leadforge ?? null)
    : null;

  let coverPageIndex: number | null = null;

  if (on("cover")) {
    coverPageIndex = 0;
    drawCover(w, {
      client,
      periodLabel,
      version: meta.version,
      showClientLogoBox: on("clientLogo"),
      showLeadforgeLogoBox: on("leadforgeLogo"),
      clientLogoImage,
      leadforgeLogoImage,
    });
    w.newPage();
  } else {
    w.title(`Planejamento Editorial — ${periodLabel}`);
    w.field("Cliente", client.companyName);
    w.spacer(6);
  }

  if (on("strategicSummary")) {
    w.section("Resumo estratégico");
    w.paragraph(buildStrategicNarrative(plan, client));
    w.spacer(8);
    const counts = formatContentCounts(plan.items);
    w.field("Posts (feed)", counts.postsLabel);
    w.field("Carrosséis", counts.carouselsLabel);
    w.field("Reels", counts.reelsLabel);
    w.field("Stories", counts.storiesLabel);
    w.field("Total geral", pluralizePt(counts.total, "conteúdo", "conteúdos"));
    w.field("Situação do planejamento", PLAN_STATUS_LABELS[plan.status]);
    w.spacer(6);
  }

  if (on("monthlyCalendar")) {
    if (hasContent("monthlyCalendar")) {
      const weeks = buildCalendarGrid(plan);
      w.ensureBlock(24 + calendarGridHeight(weeks));
      w.section("Calendário do mês");
      drawCalendarGridContent(w, weeks);
    } else {
      w.section("Calendário do mês");
      w.paragraph("Nenhum conteúdo planejado para este período.");
    }
    w.spacer(6);
  }

  if (on("contentDescriptions")) {
    w.section("Conteúdos planejados");
    if (!hasContent("contentDescriptions")) {
      w.paragraph("Nenhum conteúdo planejado para este período.");
    } else {
      for (const item of plan.items) {
        w.itemHeading(formatItemHeading(item));
        for (const field of buildContentDescriptionFields(
          item,
          options.detailLevel,
        )) {
          w.field(field.label, field.value);
        }
      }
    }
    w.spacer(6);
  }

  if (on("reelScripts")) {
    w.section("Roteiros de Reels");
    if (!hasContent("reelScripts")) {
      w.paragraph("Nenhum Reel planejado para este período.");
    } else {
      for (const item of plan.items.filter((i) => i.format === "REELS")) {
        w.itemHeading(formatItemHeading(item));
        if (item.objective) w.field("Objetivo", item.objective);
        const hasScript = Boolean(
          item.reelHook ||
            item.reelStructure ||
            item.reelScenes?.length ||
            item.reelDurationSeconds ||
            item.reelCta,
        );
        if (!hasScript) {
          w.paragraph("Roteiro detalhado não preenchido para este item.", 8.5);
        } else {
          if (item.reelDurationSeconds)
            w.field("Duração estimada", `${item.reelDurationSeconds}s`);
          if (item.reelHook) w.field("Gancho inicial", item.reelHook);
          if (item.reelStructure)
            w.field("Estrutura / narração", item.reelStructure);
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
          if (item.reelCta) w.field("Chamada para ação", item.reelCta);
          if (item.captionIdea) w.field("Legenda", item.captionIdea);
        }
      }
    }
    w.spacer(6);
  }

  if (on("storySequences")) {
    w.section("Sequências de Stories");
    if (!hasContent("storySequences")) {
      w.paragraph("Nenhuma Story planejada para este período.");
    } else {
      for (const item of plan.items.filter((i) => i.format === "STORY")) {
        w.itemHeading(formatItemHeading(item));
        if (item.objective) w.field("Objetivo da sequência", item.objective);
        if (item.cta) w.field("CTA", item.cta);
        const frames = item.storyFrames ?? [];
        if (frames.length === 0) {
          w.paragraph("Roteiro detalhado não preenchido para este item.", 8.5);
        } else {
          for (const frame of frames) {
            const interactionLabel = frame.interaction
              ? ` (${STORY_INTERACTION_LABELS[frame.interaction]})`
              : "";
            w.field(
              `Tela ${frame.frame}`,
              `${frame.content}${interactionLabel}`,
            );
          }
        }
      }
    }
    w.spacer(6);
  }

  if (on("seasonalDates")) {
    w.section("Datas sazonais utilizadas");
    if (!hasContent("seasonalDates")) {
      w.paragraph("Nenhuma data sazonal utilizada neste período.");
    } else {
      for (const item of plan.items.filter((i) => i.seasonalDateName)) {
        w.field(
          item.seasonalDateName ?? "",
          `${formatDate(item.date)} — ${item.title}${item.isContracted ? "" : " · extra, fora do pacote contratado"}`,
        );
      }
    }
    w.spacer(6);
  }

  if (on("approvalArea")) {
    w.newPage();
    drawApprovalArea(w, { version: meta.version });
  }

  stampHeaderFooter(w.pdf, w, client, periodLabel, coverPageIndex);

  return w.pdf.save();
}
