/**
 * Opções tipográficas para geração de PDF de documentos.
 * Bloco reutilizável: usado no resumo PDF de Projetos e poderá ser plugado
 * em outros geradores de PDF do painel.
 *
 * Persistido em localStorage (`lf_doc_format`) para lembrar a preferência
 * do usuário entre sessões.
 */

export type PdfFontFamily = "helvetica" | "times" | "courier";
export type TextAlign = "left" | "justify" | "center";

export interface DocumentFormatOptions {
  fontFamily: PdfFontFamily;
  bodyFontSize: number;
  titleFontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  sideMargin: number;
  textAlign: TextAlign;
  firstLineIndent: number;
  boldTitle: boolean;
}

export const DEFAULT_FORMAT: DocumentFormatOptions = {
  fontFamily: "helvetica",
  bodyFontSize: 9,
  titleFontSize: 16,
  lineHeight: 1.4,
  paragraphSpacing: 0.5,
  sideMargin: 48,
  textAlign: "left",
  firstLineIndent: 0,
  boldTitle: true,
};

export const FONT_OPTIONS: { value: PdfFontFamily; label: string }[] = [
  { value: "helvetica", label: "Helvetica (sans-serif)" },
  { value: "times", label: "Times (serif)" },
  { value: "courier", label: "Courier (monoespaçada)" },
];

export const ALIGN_OPTIONS: { value: TextAlign; label: string }[] = [
  { value: "left", label: "Alinhar à esquerda" },
  { value: "justify", label: "Justificado" },
  { value: "center", label: "Centralizado" },
];

const STORAGE_KEY = "lf_doc_format";

export function loadFormatOptions(): DocumentFormatOptions {
  if (typeof window === "undefined") return DEFAULT_FORMAT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FORMAT;
    const parsed = JSON.parse(raw) as Partial<DocumentFormatOptions>;
    return { ...DEFAULT_FORMAT, ...parsed };
  } catch {
    return DEFAULT_FORMAT;
  }
}

export function saveFormatOptions(opts: DocumentFormatOptions): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(opts));
  } catch {}
}

/** Serializa opções como query string compacta para URLs de download. */
export function formatToQueryString(opts: DocumentFormatOptions): string {
  const params = new URLSearchParams({
    ff: opts.fontFamily,
    bs: String(opts.bodyFontSize),
    ts: String(opts.titleFontSize),
    lh: String(opts.lineHeight),
    ps: String(opts.paragraphSpacing),
    sm: String(opts.sideMargin),
    ta: opts.textAlign,
    fi: String(opts.firstLineIndent),
    bt: opts.boldTitle ? "1" : "0",
  });
  return params.toString();
}

/** Lê opções de uma URLSearchParams (lado servidor) — fallback no padrão. */
export function formatFromQueryString(
  sp: URLSearchParams,
): DocumentFormatOptions {
  const num = (k: string, def: number) => {
    const v = sp.get(k);
    if (v === null) return def;
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  };
  const ff = sp.get("ff") as PdfFontFamily | null;
  const ta = sp.get("ta") as TextAlign | null;
  return {
    fontFamily:
      ff === "times" || ff === "courier" || ff === "helvetica"
        ? ff
        : DEFAULT_FORMAT.fontFamily,
    bodyFontSize: num("bs", DEFAULT_FORMAT.bodyFontSize),
    titleFontSize: num("ts", DEFAULT_FORMAT.titleFontSize),
    lineHeight: num("lh", DEFAULT_FORMAT.lineHeight),
    paragraphSpacing: num("ps", DEFAULT_FORMAT.paragraphSpacing),
    sideMargin: num("sm", DEFAULT_FORMAT.sideMargin),
    textAlign:
      ta === "left" || ta === "justify" || ta === "center"
        ? ta
        : DEFAULT_FORMAT.textAlign,
    firstLineIndent: num("fi", DEFAULT_FORMAT.firstLineIndent),
    boldTitle: sp.get("bt") !== "0",
  };
}
