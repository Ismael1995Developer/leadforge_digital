/**
 * Gerador do PDF de resumo do projeto (informações do formulário + documentos).
 * Usado no arquivamento e no botão "Baixar resumo". Base do gerador de
 * documentos; o preenchimento do modelo oficial (.docx) é uma fase seguinte.
 *
 * pdf-lib é puro JS (sem binários) — leve para o VPS.
 */

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import {
  PROJECT_FLOWS,
  CONCESSIONARIAS,
  serviceLabel,
  stageLabel,
  resolveFields,
  getProjectDocuments,
  type FieldDef,
  type DocumentTemplate,
  type ProjectFlowId,
} from "./config";
import { PRIORITY_LABELS, type Priority } from "@backend/lib/tarefas/types";
import type { ProjectDTO } from "./types";
import {
  DEFAULT_FORMAT,
  type DocumentFormatOptions,
} from "@backend/lib/documentos/format-options";

const A4 = { w: 595.28, h: 841.89 };
const ACCENT = rgb(0.02, 0.71, 0.83); // ciano
const TEXT = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.42, 0.45, 0.5);

function fontPairFor(family: DocumentFormatOptions["fontFamily"]): {
  regular: keyof typeof StandardFonts;
  bold: keyof typeof StandardFonts;
} {
  if (family === "times")
    return { regular: "TimesRoman", bold: "TimesRomanBold" };
  if (family === "courier") return { regular: "Courier", bold: "CourierBold" };
  return { regular: "Helvetica", bold: "HelveticaBold" };
}

function concessNome(sigla?: string | null): string | null {
  if (!sigla) return null;
  return CONCESSIONARIAS.find((c) => c.sigla === sigla)?.nome ?? sigla;
}

/** Converte o valor cru no rótulo legível (options, checkbox, unidade). */
function formatValue(field: FieldDef, raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "—";
  if (field.type === "checkbox")
    return raw === true || raw === "true" ? "Sim" : "Não";
  if (field.type === "select" && field.options) {
    return field.options.find((o) => o.value === raw)?.label ?? String(raw);
  }
  const s = String(raw);
  return field.unit ? `${s} ${field.unit}` : s;
}

/** Escritor sequencial com quebra de página e wrap simples. */
class Writer {
  pdf!: PDFDocument;
  page!: PDFPage;
  y = 0;
  bodySize: number;
  titleSize: number;
  lineH: number;
  paraGap: number;
  margin: number;
  align: DocumentFormatOptions["textAlign"];
  indent: number;
  boldTitle: boolean;

  constructor(
    public regular: PDFFont,
    public bold: PDFFont,
    fmt: DocumentFormatOptions,
  ) {
    this.bodySize = fmt.bodyFontSize;
    this.titleSize = fmt.titleFontSize;
    this.lineH = fmt.bodyFontSize * fmt.lineHeight;
    this.paraGap = this.lineH * (1 + fmt.paragraphSpacing);
    this.margin = fmt.sideMargin;
    this.align = fmt.textAlign;
    this.indent = fmt.firstLineIndent;
    this.boldTitle = fmt.boldTitle;
  }

  static async create(fmt: DocumentFormatOptions) {
    const pdf = await PDFDocument.create();
    const pair = fontPairFor(fmt.fontFamily);
    const regular = await pdf.embedFont(StandardFonts[pair.regular]);
    const bold = await pdf.embedFont(StandardFonts[pair.bold]);
    const w = new Writer(regular, bold, fmt);
    w.pdf = pdf;
    w.newPage();
    return w;
  }

  newPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - this.margin;
  }

  ensure(space: number) {
    if (this.y - space < this.margin) this.newPage();
  }

  private wrap(
    text: string,
    font: PDFFont,
    size: number,
    maxW: number,
  ): string[] {
    const words = text.split(/\s+/);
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

  title(text: string) {
    const titleH = this.titleSize * 1.5;
    this.ensure(titleH + 8);
    const font = this.boldTitle ? this.bold : this.regular;
    let x = this.margin;
    if (this.align === "center") {
      const w = font.widthOfTextAtSize(text, this.titleSize);
      x = (A4.w - w) / 2;
    }
    this.page.drawText(text, {
      x,
      y: this.y,
      size: this.titleSize,
      font,
      color: TEXT,
    });
    this.y -= titleH;
  }

  section(text: string) {
    const labelSize = Math.max(8, this.bodySize);
    this.ensure(labelSize * 2.5);
    this.y -= 4;
    this.page.drawText(text.toUpperCase(), {
      x: this.margin,
      y: this.y,
      size: labelSize,
      font: this.bold,
      color: ACCENT,
    });
    this.y -= 4;
    this.page.drawLine({
      start: { x: this.margin, y: this.y },
      end: { x: A4.w - this.margin, y: this.y },
      thickness: 0.5,
      color: ACCENT,
    });
    this.y -= this.lineH;
  }

  field(label: string, value: string) {
    const labelW = 150;
    const valueW = A4.w - this.margin * 2 - labelW;
    const lines = this.wrap(value, this.regular, this.bodySize, valueW);
    this.ensure(lines.length * this.lineH + 2);
    this.page.drawText(label, {
      x: this.margin,
      y: this.y,
      size: this.bodySize,
      font: this.bold,
      color: MUTED,
    });
    lines.forEach((ln, i) => {
      this.page.drawText(ln, {
        x: this.margin + labelW,
        y: this.y - i * this.lineH,
        size: this.bodySize,
        font: this.regular,
        color: TEXT,
      });
    });
    this.y -= lines.length * this.lineH + 4;
  }

  spacer(h = 8) {
    this.y -= h;
  }
}

/** Gera o PDF de resumo de um projeto. */
export async function generateProjectPdf(
  project: ProjectDTO,
  format: DocumentFormatOptions = DEFAULT_FORMAT,
): Promise<Uint8Array> {
  const w = await Writer.create(format);
  const flow = project.flow as ProjectFlowId;

  w.title(project.title);
  w.field("Documento", "Resumo do projeto");

  w.section("Projeto");
  if (project.code) w.field("Código", project.code);
  w.field("Tipo", serviceLabel(project.serviceType));
  w.field("Fluxo", PROJECT_FLOWS[flow]?.name ?? flow);
  w.field("Etapa atual", stageLabel(flow, project.stage));
  const conc = concessNome(project.concessionaria);
  if (conc) w.field("Concessionária", conc);
  if (project.uf) w.field("UF", project.uf);
  if (project.clientName) w.field("Cliente", project.clientName);
  w.field("Prioridade", PRIORITY_LABELS[project.priority as Priority] ?? "—");

  // Campos do serviço (pula uploads — vão como anexos).
  const fields = resolveFields(
    project.serviceType,
    project.concessionaria,
  ).filter((f) => f.type !== "file");
  const data = project.data ?? {};
  const byGroup = new Map<string, FieldDef[]>();
  for (const f of fields) {
    const g = f.group ?? "Dados";
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g)!.push(f);
  }
  for (const [group, gfields] of byGroup) {
    w.section(group);
    for (const f of gfields) w.field(f.label, formatValue(f, data[f.name]));
  }

  // Documentos da concessionária (Anexo E/F) preenchidos.
  const docs = getProjectDocuments(project.serviceType, project.concessionaria);
  for (const doc of docs) {
    const bag = (data[doc.id] as Record<string, unknown> | undefined) ?? {};
    w.spacer(6);
    w.section(doc.label);
    for (const f of doc.fields) w.field(f.label, formatValue(f, bag[f.name]));
  }

  // Rodapé com data de geração.
  const gen = new Date().toLocaleString("pt-BR");
  w.spacer(10);
  w.page.drawText(`Gerado em ${gen}`, {
    x: w.margin,
    y: w.margin - 16,
    size: 7,
    font: w.regular,
    color: MUTED,
  });

  return w.pdf.save();
}

/**
 * Gera o PDF do documento oficial preenchido (Anexo E, F, etc.)
 * a partir dos dados já salvos — mesmo conteúdo do .docx, em PDF.
 */
export async function generateOfficialDocumentPdf(
  doc: DocumentTemplate,
  bag: Record<string, unknown>,
  projectTitle: string,
  format: DocumentFormatOptions = DEFAULT_FORMAT,
): Promise<Uint8Array> {
  const w = await Writer.create(format);

  w.title(doc.label);
  w.field("Projeto", projectTitle);

  const byGroup = new Map<string, FieldDef[]>();
  for (const f of doc.fields) {
    if (f.type === "file") continue;
    const g = f.group ?? "Dados";
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g)!.push(f);
  }
  for (const [group, gfields] of byGroup) {
    w.section(group);
    for (const f of gfields) w.field(f.label, formatValue(f, bag[f.name]));
  }

  const gen = new Date().toLocaleString("pt-BR");
  w.spacer(10);
  w.page.drawText(`Gerado em ${gen}`, {
    x: w.margin,
    y: w.margin - 16,
    size: 7,
    font: w.regular,
    color: MUTED,
  });

  return w.pdf.save();
}
