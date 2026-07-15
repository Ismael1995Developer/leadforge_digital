/**
 * Gera o PDF do diagnóstico de Onboarding (respostas agrupadas por seção).
 * Serve como base pro desenvolvimento dos projetos do cliente — vai anexado à
 * ficha e pode ser baixado. pdf-lib é puro JS (sem binários) — leve pro VPS,
 * mesmo motor do resumo de projeto (src/lib/projetos/pdf.ts).
 */

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { ONBOARDING_SECTIONS } from "./questions";
import type { OnboardingAnswerValue, OnboardingSubmissionDTO } from "./types";

const A4 = { w: 595.28, h: 841.89 };
const ACCENT = rgb(0.95, 0.42, 0.15); // laranja LeadForge
const TEXT = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.42, 0.45, 0.5);
const MARGIN = 48;
const BODY = 10;
const LINE = BODY * 1.45;

/** Valor cru → texto exibível (checkbox vira lista separada por vírgula). */
function valueText(v: OnboardingAnswerValue): string {
  return Array.isArray(v) ? v.join(", ") : v;
}

/** Escritor sequencial com quebra de página e wrap simples. */
class Writer {
  y = 0;
  constructor(
    public pdf: PDFDocument,
    public page: PDFPage,
    public regular: PDFFont,
    public bold: PDFFont,
  ) {
    this.y = A4.h - MARGIN;
  }

  private newPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - MARGIN;
  }

  private ensure(space: number) {
    if (this.y - space < MARGIN) this.newPage();
  }

  private wrap(text: string, font: PDFFont, size: number, maxW: number) {
    const lines: string[] = [];
    for (const rawLine of text.split("\n")) {
      const words = rawLine.split(/\s+/);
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
      lines.push(cur);
    }
    return lines.length ? lines : [""];
  }

  title(text: string) {
    this.ensure(30);
    this.page.drawText(text, {
      x: MARGIN,
      y: this.y,
      size: 18,
      font: this.bold,
      color: TEXT,
    });
    this.y -= 24;
  }

  meta(text: string) {
    this.ensure(LINE);
    this.page.drawText(text, {
      x: MARGIN,
      y: this.y,
      size: 9,
      font: this.regular,
      color: MUTED,
    });
    this.y -= LINE;
  }

  section(text: string) {
    this.ensure(LINE * 2);
    this.y -= 8;
    this.page.drawText(text.toUpperCase(), {
      x: MARGIN,
      y: this.y,
      size: 10,
      font: this.bold,
      color: ACCENT,
    });
    this.y -= 5;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4.w - MARGIN, y: this.y },
      thickness: 0.5,
      color: ACCENT,
    });
    this.y -= LINE;
  }

  qa(label: string, value: string) {
    const maxW = A4.w - MARGIN * 2;
    const labelLines = this.wrap(label, this.bold, BODY, maxW);
    const valueLines = this.wrap(value, this.regular, BODY, maxW);
    this.ensure((labelLines.length + valueLines.length) * LINE + 6);
    for (const ln of labelLines) {
      this.page.drawText(ln, {
        x: MARGIN,
        y: this.y,
        size: BODY,
        font: this.bold,
        color: MUTED,
      });
      this.y -= LINE;
    }
    for (const ln of valueLines) {
      this.page.drawText(ln, {
        x: MARGIN,
        y: this.y,
        size: BODY,
        font: this.regular,
        color: TEXT,
      });
      this.y -= LINE;
    }
    this.y -= 4;
  }

  footer() {
    const gen = new Date().toLocaleString("pt-BR");
    this.page.drawText(`Gerado em ${gen}`, {
      x: MARGIN,
      y: MARGIN - 16,
      size: 7,
      font: this.regular,
      color: MUTED,
    });
  }
}

/** Monta o PDF do diagnóstico a partir das respostas salvas. */
export async function generateOnboardingPdf(
  submission: OnboardingSubmissionDTO,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([A4.w, A4.h]);
  const w = new Writer(pdf, page, regular, bold);

  const clientName = submission.clientName ?? "Cliente";
  w.title("Diagnóstico de Onboarding");
  w.meta(clientName);
  w.meta(
    `Preenchido em ${new Date(submission.createdAt).toLocaleDateString("pt-BR")}`,
  );
  w.y -= 6;

  const answers = submission.answers ?? {};
  for (const section of ONBOARDING_SECTIONS) {
    const answered = section.questions
      .map((q) => ({ q, v: answers[q.id] }))
      .filter(({ v }) =>
        Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim(),
      );
    if (answered.length === 0) continue;

    w.section(section.title);
    for (const { q, v } of answered) {
      w.qa(q.label, valueText(v as OnboardingAnswerValue));
    }
  }

  if (submission.documents.length > 0) {
    w.section("Anexos");
    for (const d of submission.documents) {
      const kind = d.kind === "logotipo" ? "Logotipo" : "Materiais";
      w.qa(kind, d.fileName);
    }
  }

  w.footer();
  return pdf.save();
}
