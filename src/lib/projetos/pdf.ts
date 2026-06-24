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
  type ProjectFlowId,
} from "./config";
import { PRIORITY_LABELS, type Priority } from "@/lib/tarefas/types";
import type { ProjectDTO } from "./types";

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 48;
const ACCENT = rgb(0.02, 0.71, 0.83); // ciano
const TEXT = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.42, 0.45, 0.5);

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
  constructor(
    public regular: PDFFont,
    public bold: PDFFont,
  ) {}

  static async create() {
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const w = new Writer(regular, bold);
    w.pdf = pdf;
    w.newPage();
    return w;
  }

  newPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - MARGIN;
  }

  ensure(space: number) {
    if (this.y - space < MARGIN) this.newPage();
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
    this.ensure(28);
    this.page.drawText(text, {
      x: MARGIN,
      y: this.y,
      size: 16,
      font: this.bold,
      color: TEXT,
    });
    this.y -= 24;
  }

  section(text: string) {
    this.ensure(22);
    this.y -= 4;
    this.page.drawText(text.toUpperCase(), {
      x: MARGIN,
      y: this.y,
      size: 9,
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
    this.y -= 12;
  }

  field(label: string, value: string) {
    const labelW = 150;
    const valueW = A4.w - MARGIN * 2 - labelW;
    const lines = this.wrap(value, this.regular, 9, valueW);
    this.ensure(lines.length * 12 + 2);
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
        y: this.y - i * 12,
        size: 9,
        font: this.regular,
        color: TEXT,
      });
    });
    this.y -= lines.length * 12 + 4;
  }

  spacer(h = 8) {
    this.y -= h;
  }
}

/** Gera o PDF de resumo de um projeto. */
export async function generateProjectPdf(
  project: ProjectDTO,
): Promise<Uint8Array> {
  const w = await Writer.create();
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
    x: MARGIN,
    y: MARGIN - 16,
    size: 7,
    font: w.regular,
    color: MUTED,
  });

  return w.pdf.save();
}
