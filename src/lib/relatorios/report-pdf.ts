/**
 * PDF do relatório (Fase C3) — desenha o snapshot com pdf-lib, a mesma
 * biblioteca dos PDFs de projeto e de planejamento editorial (puro JS, sem
 * navegador headless no servidor).
 *
 * Gráficos: barras horizontais desenhadas como retângulos — seguro, sem
 * renderizar SVG nem depender de canvas. Fonte padrão Helvetica: texto fora
 * do conjunto WinAnsi (emoji, setas) é trocado ou removido antes de
 * desenhar, para um nome de projeto com emoji nunca derrubar o PDF.
 *
 * `renderDocumentPdf` usa o MESMO escritor para documentos de texto longo
 * (ex.: documentação do projeto enviada ao Client): outro cabeçalho e a
 * seção `text`, que quebra linha em vez de truncar.
 */

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
  type RGB,
} from "pdf-lib";
import type { ReportSnapshot, SnapshotSection } from "./snapshot";

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 40;
const CONTENT_W = A4.w - MARGIN * 2;
const FOOTER_H = 28;
const TEXT = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const LINE = rgb(0.89, 0.91, 0.94);
const ZEBRA = rgb(0.97, 0.98, 0.99);
const BAR_COLORS: RGB[] = [rgb(0.98, 0.45, 0.09), rgb(0.05, 0.65, 0.91)];

const REPLACEMENTS: Record<string, string> = {
  "→": "->",
  "←": "<-",
  "≥": ">=",
  "≤": "<=",
  "✓": "v",
};

class PdfWriter {
  page!: PDFPage;
  y = 0;
  private charset: Set<number>;

  constructor(
    readonly pdf: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
    /** Linha repetida no topo da 2ª página em diante. */
    readonly runningHeader: string,
  ) {
    this.charset = new Set(regular.getCharacterSet());
    this.newPage();
  }

  safe(text: string): string {
    let out = "";
    for (const ch of text.replace(/[\r\n\t]+/g, " ")) {
      if (this.charset.has(ch.codePointAt(0)!)) out += ch;
      else if (REPLACEMENTS[ch]) out += REPLACEMENTS[ch];
    }
    return out;
  }

  fit(text: string, font: PDFFont, size: number, maxW: number): string {
    let t = this.safe(text);
    if (font.widthOfTextAtSize(t, size) <= maxW) return t;
    while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > maxW) {
      t = t.slice(0, -1);
    }
    return `${t}…`;
  }

  newPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - MARGIN;
    if (this.pdf.getPageCount() > 1) {
      this.text(this.runningHeader, { size: 8, color: MUTED });
      this.y -= 6;
    }
  }

  ensure(height: number) {
    if (this.y - height < MARGIN + FOOTER_H) this.newPage();
  }

  text(
    value: string,
    opts: {
      x?: number;
      size?: number;
      font?: PDFFont;
      color?: RGB;
      maxW?: number;
      align?: "left" | "right";
      advance?: boolean;
    } = {},
  ) {
    const size = opts.size ?? 10;
    const font = opts.font ?? this.regular;
    const maxW = opts.maxW ?? CONTENT_W;
    const t = this.fit(value, font, size, maxW);
    const x0 = opts.x ?? MARGIN;
    const x =
      opts.align === "right" ? x0 + maxW - font.widthOfTextAtSize(t, size) : x0;
    this.page.drawText(t, {
      x,
      y: this.y - size,
      size,
      font,
      color: opts.color ?? TEXT,
    });
    if (opts.advance !== false) this.y -= size + 4;
  }

  /** Parágrafo curto fica inteiro na mesma página (sem linha órfã). */
  wrapped(
    value: string,
    size: number,
    color: RGB,
    opts: { font?: PDFFont; indent?: number } = {},
  ) {
    const font = opts.font ?? this.regular;
    const indent = opts.indent ?? 0;
    const maxW = CONTENT_W - indent;
    const lines: string[] = [];
    let line = "";
    for (const w of this.safe(value).split(" ")) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    const lineH = size + 4;
    if (lines.length * lineH <= A4.h / 4) this.ensure(lines.length * lineH);
    for (const l of lines) {
      this.ensure(lineH);
      this.text(l, { size, color, font, x: MARGIN + indent, maxW });
    }
  }

  sectionTitle(title: string) {
    this.ensure(40);
    this.y -= 10;
    this.text(title, { size: 12, font: this.bold });
    this.y -= 2;
  }
}

function drawHeader(w: PdfWriter, s: ReportSnapshot) {
  w.text(s.spaceName, { size: 10, color: MUTED });
  w.text(`Relatório ${s.title}`, { size: 20, font: w.bold });
  w.y -= 2;
  w.text(`Período: ${s.periodLabel}`, { size: 10 });
  w.text(`Gerado em ${s.generatedAtLabel}`, { size: 9, color: MUTED });
  if (s.filterLabels.length) {
    w.text(s.filterLabels.join(" · "), { size: 9, color: MUTED });
  }
  drawHeaderRule(w);
}

function drawHeaderRule(w: PdfWriter) {
  w.y -= 4;
  w.page.drawRectangle({
    x: MARGIN,
    y: w.y,
    width: CONTENT_W,
    height: 2,
    color: BAR_COLORS[0],
  });
  w.y -= 8;
}

function drawKpis(
  w: PdfWriter,
  section: Extract<SnapshotSection, { type: "kpis" }>,
) {
  w.sectionTitle(section.title);
  const cols = 3;
  const gap = 8;
  const boxW = (CONTENT_W - gap * (cols - 1)) / cols;
  const boxH = 46;
  for (let i = 0; i < section.items.length; i += cols) {
    w.ensure(boxH + gap);
    const top = w.y;
    section.items.slice(i, i + cols).forEach((k, j) => {
      const x = MARGIN + j * (boxW + gap);
      w.page.drawRectangle({
        x,
        y: top - boxH,
        width: boxW,
        height: boxH,
        borderColor: LINE,
        borderWidth: 1,
      });
      w.y = top - 6;
      w.text(k.label, { x: x + 8, size: 8, color: MUTED, maxW: boxW - 16 });
      w.text(k.value, {
        x: x + 8,
        size: 13,
        font: w.bold,
        maxW: boxW - 16,
      });
      if (k.hint) {
        w.text(k.hint, { x: x + 8, size: 7, color: MUTED, maxW: boxW - 16 });
      }
    });
    w.y = top - boxH - gap;
  }
}

function drawBars(
  w: PdfWriter,
  section: Extract<SnapshotSection, { type: "bars" }>,
) {
  w.sectionTitle(section.title);
  if (section.rows.length === 0) {
    w.text("Sem dados no período.", { size: 9, color: MUTED });
    return;
  }
  if (section.legend) {
    w.ensure(14);
    let x = MARGIN;
    section.legend.forEach((l, i) => {
      w.page.drawRectangle({
        x,
        y: w.y - 8,
        width: 8,
        height: 8,
        color: BAR_COLORS[i % BAR_COLORS.length],
      });
      w.text(l, { x: x + 12, size: 8, color: MUTED, advance: false });
      x += 16 + w.regular.widthOfTextAtSize(w.safe(l), 8) + 12;
    });
    w.y -= 14;
  }
  const labelW = 150;
  const valueW = 100;
  const barW = CONTENT_W - labelW - valueW - 12;
  const max = Math.max(1, ...section.rows.flatMap((r) => r.values));
  for (const row of section.rows) {
    const barH = 5;
    const rowH = Math.max(12, row.values.length * (barH + 2) + 4);
    w.ensure(rowH);
    const top = w.y;
    w.text(row.label, { size: 8, maxW: labelW - 6, advance: false });
    row.values.forEach((v, i) => {
      const width = v > 0 ? Math.max(1, (v / max) * barW) : 0;
      if (width > 0) {
        w.page.drawRectangle({
          x: MARGIN + labelW,
          y: top - 3 - (i + 1) * (barH + 2) + 2,
          width,
          height: barH,
          color: BAR_COLORS[i % BAR_COLORS.length],
        });
      }
    });
    w.text(row.display, {
      x: MARGIN + labelW + barW + 12,
      size: 8,
      maxW: valueW,
      align: "right",
      advance: false,
    });
    w.y = top - rowH;
  }
}

function drawTable(
  w: PdfWriter,
  section: Extract<SnapshotSection, { type: "table" }>,
) {
  w.sectionTitle(section.title);
  if (section.rows.length === 0) {
    w.text("Nenhum registro no período.", { size: 9, color: MUTED });
    return;
  }
  // Largura proporcional ao conteúdo típico da coluna, com piso e teto.
  const weights = section.columns.map((c, i) => {
    const lengths = section.rows.slice(0, 30).map((r) => (r[i] ?? "").length);
    const avg =
      lengths.reduce((s, n) => s + n, 0) / Math.max(1, lengths.length);
    return Math.min(30, Math.max(6, Math.max(avg, c.length * 0.7)));
  });
  const total = weights.reduce((s, n) => s + n, 0);
  const widths = weights.map((wt) => (wt / total) * CONTENT_W);
  const rowH = 14;

  const header = () => {
    w.ensure(rowH * 2);
    let x = MARGIN;
    section.columns.forEach((c, i) => {
      w.text(c, {
        x: x + 3,
        size: 8,
        font: w.bold,
        color: MUTED,
        maxW: widths[i] - 6,
        advance: false,
      });
      x += widths[i];
    });
    w.y -= rowH;
    w.page.drawRectangle({
      x: MARGIN,
      y: w.y + 2,
      width: CONTENT_W,
      height: 1,
      color: LINE,
    });
  };

  header();
  section.rows.forEach((row, index) => {
    if (w.y - rowH < MARGIN + FOOTER_H) {
      w.newPage();
      header();
    }
    if (index % 2 === 1) {
      w.page.drawRectangle({
        x: MARGIN,
        y: w.y - rowH + 2,
        width: CONTENT_W,
        height: rowH,
        color: ZEBRA,
      });
    }
    let x = MARGIN;
    row.forEach((cell, i) => {
      w.text(cell, {
        x: x + 3,
        size: 8,
        maxW: widths[i] - 6,
        advance: false,
      });
      x += widths[i];
    });
    w.y -= rowH;
  });
  if (section.note) {
    w.y -= 2;
    w.wrapped(section.note, 8, MUTED);
  }
}

/** Item de uma seção de texto: título em negrito, linha de apoio e campos. */
export interface DocumentTextEntry {
  heading?: string;
  meta?: string;
  /** Campos rotulados; mais de uma linha vira lista com marcador. */
  fields: { label: string; lines: string[] }[];
}

export type DocumentPdfSection =
  | SnapshotSection
  | { type: "text"; title: string; entries: DocumentTextEntry[] };

export interface DocumentPdfSpec {
  /** Linha pequena acima do título (ex.: nome do espaço). */
  eyebrow: string;
  title: string;
  /** Linhas de identificação sob o título. */
  headerLines: string[];
  /** Topo da 2ª página em diante e início do rodapé. */
  runningHeader: string;
  /** Metadado Title do arquivo. */
  pdfTitle: string;
  sections: DocumentPdfSection[];
}

function drawTextSection(
  w: PdfWriter,
  section: Extract<DocumentPdfSection, { type: "text" }>,
) {
  w.sectionTitle(section.title);
  for (const entry of section.entries) {
    if (entry.heading) {
      w.ensure(32);
      w.y -= 2;
      w.wrapped(entry.heading, 10, TEXT, { font: w.bold });
    }
    if (entry.meta) w.wrapped(entry.meta, 8, MUTED);
    for (const field of entry.fields) {
      if (field.lines.length === 0) continue;
      w.ensure(26);
      w.text(field.label, { size: 8, font: w.bold, color: MUTED });
      const list = field.lines.length > 1;
      for (const line of field.lines) {
        w.wrapped(list ? `• ${line}` : line, 9, TEXT, {
          indent: list ? 8 : 0,
        });
      }
      w.y -= 3;
    }
    w.y -= 6;
  }
}

function drawSection(w: PdfWriter, section: DocumentPdfSection) {
  if (section.type === "kpis") drawKpis(w, section);
  else if (section.type === "bars") drawBars(w, section);
  else if (section.type === "table") drawTable(w, section);
  else if (section.type === "text") drawTextSection(w, section);
  else {
    w.y -= 8;
    w.wrapped(section.text, 8, MUTED);
  }
}

function stampFooters(w: PdfWriter, prefix: string) {
  const pages = w.pdf.getPages();
  pages.forEach((page, i) => {
    const footer = w.safe(`${prefix} · Página ${i + 1} de ${pages.length}`);
    page.drawText(footer, {
      x: MARGIN,
      y: MARGIN / 2,
      size: 8,
      font: w.regular,
      color: MUTED,
    });
  });
}

async function createWriter(
  creator: string,
  title: string,
  runningHeader: string,
): Promise<PdfWriter> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator(creator);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  return new PdfWriter(pdf, regular, bold, runningHeader);
}

export async function renderReportPdf(
  snapshot: ReportSnapshot,
): Promise<Uint8Array> {
  const w = await createWriter(
    snapshot.spaceName,
    `Relatório ${snapshot.title} — ${snapshot.periodLabel}`,
    `${snapshot.spaceName} · Relatório ${snapshot.title} · ${snapshot.periodLabel}`,
  );

  drawHeader(w, snapshot);
  for (const section of snapshot.sections) drawSection(w, section);

  stampFooters(
    w,
    `${snapshot.spaceName} · Gerado em ${snapshot.generatedAtLabel}`,
  );
  return w.pdf.save();
}

export async function renderDocumentPdf(
  spec: DocumentPdfSpec,
): Promise<Uint8Array> {
  const w = await createWriter(spec.eyebrow, spec.pdfTitle, spec.runningHeader);

  w.text(spec.eyebrow, { size: 10, color: MUTED });
  w.wrapped(spec.title, 20, TEXT, { font: w.bold });
  w.y -= 2;
  for (const line of spec.headerLines) w.text(line, { size: 10 });
  drawHeaderRule(w);

  for (const section of spec.sections) drawSection(w, section);

  stampFooters(w, spec.runningHeader);
  return w.pdf.save();
}
