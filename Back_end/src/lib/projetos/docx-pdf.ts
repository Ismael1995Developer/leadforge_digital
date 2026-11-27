/**
 * Desenha um .docx já preenchido (Anexo E/F, modelo da RGE ou embutido)
 * como PDF. O botão PDF precisa ser o mesmo formulário do Word; a lista
 * genérica de campos não é o padrão da concessionária.
 *
 * pdf-lib não abre .docx. Aqui lemos o WordprocessingML (parágrafos e
 * tabelas) e desenhamos com a fonte padrão, sem LibreOffice — a API
 * em produção não tem memória para um conversor externo.
 */

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import PizZip from "pizzip";

const A4 = { w: 595.28, h: 841.89 };
const TEXT = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.35, 0.38, 0.42);
const LINHA = rgb(0.25, 0.28, 0.32);
const BRANCO = rgb(1, 1, 1);
const PAD = 3;

const TROCA: Record<string, string> = {
  "\u2013": "-",
  "\u2014": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2022": "*",
  "\u2610": "[ ]",
  "\u2611": "[X]",
  "\u2612": "[X]",
  "\u00A0": " ",
};

type OpenTok = {
  k: "open";
  name: string;
  attrs: Record<string, string>;
  self: boolean;
};
type Tok = OpenTok | { k: "close"; name: string } | { k: "text"; text: string };

type Seg = { text: string; bold: boolean; size: number };
type Para = { align: "left" | "center" | "right"; segs: Seg[] };
type Cell = {
  span: number;
  fill: ReturnType<typeof rgb> | null;
  vAlign: "top" | "center" | "bottom";
  paras: Para[];
};
type Row = { height: number; cells: Cell[] };
type Table = { cols: number[]; rows: Row[] };
type Block = { type: "p"; para: Para } | { type: "tbl"; table: Table };
type Line = { segs: Seg[]; width: number; size: number };

function local(nome: string): string {
  const i = nome.indexOf(":");
  return i >= 0 ? nome.slice(i + 1) : nome;
}

function textoPdf(valor: string): string {
  let out = "";
  for (const ch of valor) {
    const troca = TROCA[ch];
    if (troca !== undefined) {
      out += troca;
      continue;
    }
    const c = ch.codePointAt(0) ?? 0;
    if (c < 32 || (c >= 0x7f && c <= 0x9f) || c === 0xad) continue;
    out += c > 255 ? "?" : ch;
  }
  return out;
}

function decodeXml(valor: string): string {
  return valor
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function tokenizar(xml: string): Tok[] {
  const out: Tok[] = [];
  for (const raw of xml.match(/<[^>]+>|[^<]+/g) ?? []) {
    if (!raw.startsWith("<")) {
      if (raw.length) out.push({ k: "text", text: raw });
      continue;
    }
    if (raw.startsWith("</")) {
      out.push({
        k: "close",
        name: local(raw.slice(2).replace(/[\s>/].*/, "")),
      });
      continue;
    }
    if (raw.startsWith("<?") || raw.startsWith("<!")) continue;
    const self = raw.endsWith("/>");
    const body = raw.slice(1, self ? -2 : -1).trim();
    const attrs: Record<string, string> = {};
    for (const a of body.matchAll(/([\w:]+)="([^"]*)"/g)) {
      attrs[local(a[1] ?? "")] = a[2] ?? "";
    }
    out.push({
      k: "open",
      name: local(body.split(/\s/, 1)[0] ?? ""),
      attrs,
      self,
    });
  }
  return out;
}

function dentro(tokens: Tok[], aberto: number): { inner: Tok[]; next: number } {
  const open = tokens[aberto];
  if (!open || open.k !== "open" || open.self) {
    return { inner: [], next: aberto + 1 };
  }
  let depth = 1;
  let i = aberto + 1;
  const start = i;
  while (i < tokens.length && depth > 0) {
    const t = tokens[i]!;
    if (t.k === "open" && !t.self && t.name === open.name) depth++;
    else if (t.k === "close" && t.name === open.name) {
      depth--;
      if (depth === 0) break;
    }
    i++;
  }
  return {
    inner: tokens.slice(start, i),
    next: Math.min(i + 1, tokens.length),
  };
}

function paragrafo(tokens: Tok[]): Para {
  let align: Para["align"] = "left";
  let defBold = false;
  let defSize = 10;
  let bold = false;
  let size = 10;
  const segs: Seg[] = [];
  let anterior = "";
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.k === "open" && t.name === "pPr") {
      const fatia = dentro(tokens, i);
      const props = propsDe(fatia.inner);
      if (props.align) align = props.align;
      if (props.bold !== undefined) defBold = props.bold;
      if (props.size !== undefined) defSize = props.size;
      bold = defBold;
      size = defSize;
      i = fatia.next;
      continue;
    }
    if (t.k === "open" && t.name === "del") {
      i = dentro(tokens, i).next;
      continue;
    }
    if (t.k === "open" && t.name === "r") {
      bold = defBold;
      size = defSize;
      i++;
      continue;
    }
    if (t.k === "open" && t.name === "rPr") {
      const fatia = dentro(tokens, i);
      const props = propsDe(fatia.inner);
      if (props.bold !== undefined) bold = props.bold;
      if (props.size !== undefined) size = props.size;
      i = fatia.next;
      continue;
    }
    if (t.k === "open" && (t.name === "tab" || t.name === "br")) {
      segs.push({ text: t.name === "br" ? "\n" : " ", bold, size });
      i++;
      continue;
    }
    if (t.k === "open" && t.name === "t") {
      const fatia = dentro(tokens, i);
      const bruto = fatia.inner
        .filter(
          (item): item is { k: "text"; text: string } => item.k === "text",
        )
        .map((item) => item.text)
        .join("");
      const text = textoPdf(decodeXml(bruto));
      if (text && !(text === anterior && text.length > 40)) {
        segs.push({ text, bold, size });
        anterior = text;
      }
      i = fatia.next;
      continue;
    }
    i++;
  }
  return { align, segs };
}

function propsDe(tokens: Tok[]): {
  bold?: boolean;
  size?: number;
  align?: Para["align"];
} {
  let bold: boolean | undefined;
  let size: number | undefined;
  let align: Para["align"] | undefined;
  for (const t of tokens) {
    if (t.k !== "open") continue;
    if (t.name === "b" || t.name === "bCs") {
      const v = t.attrs.val;
      bold = v === undefined || v === "1" || v === "true" || v === "on";
    }
    if (t.name === "sz") {
      const n = Number(t.attrs.val);
      if (Number.isFinite(n) && n > 0) size = Math.min(16, Math.max(7, n / 2));
    }
    if (t.name === "jc") {
      align =
        t.attrs.val === "center" || t.attrs.val === "right"
          ? t.attrs.val
          : "left";
    }
  }
  return { bold, size, align };
}

function blocos(tokens: Tok[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.k === "open" && t.name === "p") {
      const fatia = dentro(tokens, i);
      out.push({ type: "p", para: paragrafo(fatia.inner) });
      i = fatia.next;
      continue;
    }
    if (t.k === "open" && t.name === "tbl") {
      const fatia = dentro(tokens, i);
      out.push({ type: "tbl", table: tabela(fatia.inner) });
      i = fatia.next;
      continue;
    }
    i++;
  }
  return out;
}

function tabela(tokens: Tok[]): Table {
  const cols: number[] = [];
  const rows: Row[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.k === "open" && t.name === "tblGrid") {
      for (const c of dentro(tokens, i).inner) {
        if (c.k === "open" && c.name === "gridCol") {
          const w = Number(c.attrs.w);
          cols.push(Number.isFinite(w) && w > 0 ? w : 1);
        }
      }
      i = dentro(tokens, i).next;
      continue;
    }
    if (t.k === "open" && t.name === "tr") {
      const fatia = dentro(tokens, i);
      rows.push(linha(fatia.inner));
      i = fatia.next;
      continue;
    }
    i++;
  }
  if (!cols.length) {
    const n = Math.max(
      1,
      ...rows.map((row) => row.cells.reduce((s, cell) => s + cell.span, 0)),
    );
    cols.push(...Array.from({ length: n }, () => 1));
  }
  return { cols, rows };
}

function linha(tokens: Tok[]): Row {
  let height = 0;
  const cells: Cell[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.k === "open" && t.name === "trPr") {
      for (const c of dentro(tokens, i).inner) {
        if (c.k === "open" && c.name === "trHeight") {
          const n = Number(c.attrs.val);
          if (Number.isFinite(n) && n > 0) height = n / 20;
        }
      }
      i = dentro(tokens, i).next;
      continue;
    }
    if (t.k === "open" && t.name === "tc") {
      cells.push(celula(dentro(tokens, i).inner));
      i = dentro(tokens, i).next;
      continue;
    }
    i++;
  }
  return { height, cells };
}

function celula(tokens: Tok[]): Cell {
  let span = 1;
  let fill: Cell["fill"] = null;
  let vAlign: Cell["vAlign"] = "top";
  const resto: Tok[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.k === "open" && t.name === "tcPr") {
      for (const c of dentro(tokens, i).inner) {
        if (c.k !== "open") continue;
        if (c.name === "gridSpan") {
          const n = Number(c.attrs.val);
          if (Number.isFinite(n) && n > 0) span = n;
        }
        if (c.name === "shd") {
          const hex = c.attrs.fill;
          if (hex && /^[0-9A-Fa-f]{6}$/.test(hex)) fill = cor(hex);
        }
        if (c.name === "vAlign") {
          if (c.attrs.val === "center" || c.attrs.val === "bottom") {
            vAlign = c.attrs.val;
          }
        }
      }
      i = dentro(tokens, i).next;
      continue;
    }
    resto.push(t);
    i++;
  }
  return { span, fill, vAlign, paras: paragrafosDe(blocos(resto)) };
}

function cor(hex: string) {
  const n = parseInt(hex, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function plain(para: Para): string {
  return para.segs
    .map((s) => s.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function paragrafosDe(lista: Block[]): Para[] {
  const out: Para[] = [];
  let anterior = "";
  for (const bloco of lista) {
    const paras =
      bloco.type === "p" ? [bloco.para] : parasDaTabela(bloco.table);
    for (const para of paras) {
      const texto = plain(para);
      if (!texto || texto === anterior) continue;
      anterior = texto;
      out.push(para);
    }
  }
  return out;
}

function parasDaTabela(table: Table): Para[] {
  const out: Para[] = [];
  for (const row of table.rows) {
    for (const cell of row.cells) out.push(...cell.paras);
  }
  return out;
}

function parte(xml: string): Tok[] {
  const tokens = tokenizar(xml);
  const i = tokens.findIndex(
    (t) =>
      t.k === "open" &&
      (t.name === "body" || t.name === "hdr" || t.name === "ftr"),
  );
  return i >= 0 ? dentro(tokens, i).inner : tokens;
}

function margens(xml: string) {
  const m = xml.match(/<w:pgMar\b([^>]*)\/?>/);
  const attrs: Record<string, string> = {};
  for (const a of (m?.[1] ?? "").matchAll(/([\w:]+)="([^"]*)"/g)) {
    attrs[local(a[1] ?? "")] = a[2] ?? "";
  }
  const tw = (nome: string, padrao: number) => {
    const n = Number(attrs[nome]);
    return Number.isFinite(n) && n > 0 ? n / 20 : padrao;
  };
  return {
    top: tw("top", 48),
    right: tw("right", 36),
    bottom: tw("bottom", 48),
    left: tw("left", 36),
  };
}

function arquivos(zip: PizZip, prefixo: string): string[] {
  return Object.keys(zip.files)
    .filter((nome) => new RegExp(`^word/${prefixo}\\d+\\.xml$`).test(nome))
    .sort();
}

/** Converte o .docx preenchido em PDF no formato do formulário. */
export async function renderDocxAsPdf(
  docx: Buffer | Uint8Array,
  title = "",
): Promise<Uint8Array> {
  const zip = new PizZip(docx);
  const entry = zip.file("word/document.xml");
  if (!entry) throw new Error("Modelo .docx sem word/document.xml");
  const xml = entry.asText();
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(title);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const desenho = new Desenho(pdf, regular, bold, xml);

  for (const nome of arquivos(zip, "header")) {
    const header = zip.file(nome)?.asText() ?? "";
    desenho.cabecalho.push(...paragrafosDe(blocos(parte(header))));
    if (!desenho.imagem && /w:drawing|a:blip/.test(header)) {
      const media = Object.keys(zip.files).find((item) =>
        item.startsWith("word/media/"),
      );
      const bytes = media ? zip.file(media)?.asUint8Array() : undefined;
      if (bytes) {
        try {
          desenho.imagem = await pdf.embedPng(bytes);
        } catch {
          try {
            desenho.imagem = await pdf.embedJpg(bytes);
          } catch {
            desenho.imagem = null;
          }
        }
      }
    }
  }
  for (const nome of arquivos(zip, "footer")) {
    const texto = paragrafosDe(blocos(parte(zip.file(nome)?.asText() ?? "")))
      .map((para) => plain(para))
      .filter((item) => item.length > 12 && !/^p[aá]gina\b/i.test(item))
      .join(" ");
    if (texto) desenho.rodape = texto;
  }

  desenho.novaPagina();
  for (const bloco of blocos(parte(xml))) desenho.bloco(bloco);
  desenho.rodapes();
  return pdf.save();
}

class Desenho {
  page!: PDFPage;
  y = 0;
  pageTop = 0;
  bottom = 48;
  cabecalho: Para[] = [];
  rodape = "";
  imagem: PDFImage | null = null;
  private readonly margem: ReturnType<typeof margens>;

  constructor(
    private readonly pdf: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    xml: string,
  ) {
    this.margem = margens(xml);
  }

  private get esquerda() {
    return this.margem.left;
  }

  private get largura() {
    return A4.w - this.margem.left - this.margem.right;
  }

  novaPagina() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    let y = A4.h - this.margem.top;
    const piso = y - 150;
    if (this.imagem) {
      const h = 28;
      const w = Math.min(120, (this.imagem.width / this.imagem.height) * h);
      this.page.drawImage(this.imagem, {
        x: this.esquerda,
        y: y - h,
        width: w,
        height: h,
      });
      y -= h + 6;
    }
    for (const para of this.cabecalho) {
      if (y < piso) break;
      y = this.pintar(para, this.esquerda, y, this.largura);
    }
    this.y = y - 4;
    this.pageTop = this.y;
    this.bottom = Math.max(this.margem.bottom, this.rodape ? 46 : 28);
  }

  private garantir(altura: number) {
    if (this.y - altura >= this.bottom) return;
    if (this.pageTop - this.y > 1) this.novaPagina();
  }

  bloco(block: Block) {
    if (block.type === "p") {
      const altura = this.alturaParagrafo(block.para, this.largura);
      if (altura === 0) return;
      this.garantir(altura);
      this.y = this.pintar(block.para, this.esquerda, this.y, this.largura);
      return;
    }
    const cols = this.colunas(block.table, this.largura);
    for (const row of block.table.rows) {
      const altura = this.alturaLinha(row, cols);
      this.garantir(altura);
      this.y = this.pintarLinha(row, cols, this.y, altura);
    }
  }

  private colunas(table: Table, maxW: number): number[] {
    const soma = table.cols.reduce((s, n) => s + n, 0) || 1;
    return table.cols.map((n) => (n / soma) * maxW);
  }

  private larguraSpan(cols: number[], inicio: number, span: number): number {
    let w = 0;
    for (let i = 0; i < span; i++) w += cols[inicio + i] ?? 0;
    return w;
  }

  private alturaLinha(row: Row, cols: number[]): number {
    let altura = row.height;
    let col = 0;
    for (const cell of row.cells) {
      const inner = this.larguraSpan(cols, col, cell.span) - PAD * 2;
      let h = PAD * 2;
      for (const para of cell.paras) h += this.alturaParagrafo(para, inner);
      altura = Math.max(altura, h);
      col += cell.span;
    }
    return altura;
  }

  private pintarLinha(row: Row, cols: number[], topo: number, altura: number) {
    let x = this.esquerda;
    let col = 0;
    for (const cell of row.cells) {
      const w = this.larguraSpan(cols, col, cell.span);
      this.page.drawRectangle({
        x,
        y: topo - altura,
        width: Math.max(w, 0.4),
        height: altura,
        color: cell.fill ?? BRANCO,
        borderColor: LINHA,
        borderWidth: 0.4,
      });
      const inner = w - PAD * 2;
      if (inner >= 4) {
        const conteudo = cell.paras.reduce(
          (s, para) => s + this.alturaParagrafo(para, inner),
          0,
        );
        let y = topo - PAD;
        if (cell.vAlign === "center")
          y -= Math.max(0, (altura - PAD * 2 - conteudo) / 2);
        if (cell.vAlign === "bottom")
          y -= Math.max(0, altura - PAD * 2 - conteudo);
        for (const para of cell.paras) y = this.pintar(para, x + PAD, y, inner);
      }
      x += w;
      col += cell.span;
    }
    return topo - altura;
  }

  private alturaParagrafo(para: Para, maxW: number): number {
    const linhas = this.linhas(para, Math.max(maxW, 8));
    if (!linhas) return 0;
    return linhas.reduce((s, linha) => s + linha.size * 1.25, 0);
  }

  private pintar(para: Para, x: number, y: number, maxW: number): number {
    const linhas = this.linhas(para, Math.max(maxW, 8));
    if (!linhas) return y;
    for (const linha of linhas) {
      y -= linha.size;
      let dx = 0;
      if (para.align === "center") dx = Math.max(0, (maxW - linha.width) / 2);
      if (para.align === "right") dx = Math.max(0, maxW - linha.width);
      let cx = x + dx;
      for (const seg of linha.segs) {
        if (!seg.text) continue;
        this.escrever(seg.text, cx, y, seg.size, seg.bold);
        cx += this.medida(seg.text, seg.bold, seg.size);
      }
      y -= linha.size * 0.25;
    }
    return y;
  }

  private linhas(para: Para, maxW: number): Line[] | null {
    if (!plain(para)) return null;
    const linhas: Line[] = [];
    let atual: Seg[] = [];
    let largura = 0;
    let tamanho = 10;
    const fecha = () => {
      linhas.push({ segs: atual, width: largura, size: tamanho });
      atual = [];
      largura = 0;
      tamanho = 10;
    };
    const empurra = (text: string, bold: boolean, size: number) => {
      atual.push({ text, bold, size });
      largura += this.medida(text, bold, size);
      tamanho = Math.max(tamanho, size);
    };
    for (const seg of para.segs) {
      for (const parte of seg.text.split(/(\n)/)) {
        if (parte === "\n") {
          if (atual.length) fecha();
          continue;
        }
        for (const palavra of parte.split(/(\s+)/)) {
          if (!palavra) continue;
          if (!palavra.trim() && atual.length === 0) continue;
          const w = this.medida(palavra, seg.bold, seg.size);
          if (largura + w > maxW && largura > 0 && palavra.trim()) fecha();
          if (w > maxW && palavra.trim()) {
            let buf = "";
            for (const ch of palavra) {
              const proximo = buf + ch;
              if (this.medida(proximo, seg.bold, seg.size) > maxW && buf) {
                empurra(buf, seg.bold, seg.size);
                fecha();
                buf = ch;
              } else buf = proximo;
            }
            if (buf) empurra(buf, seg.bold, seg.size);
            continue;
          }
          empurra(palavra, seg.bold, seg.size);
        }
      }
    }
    if (atual.length) fecha();
    return linhas.length ? linhas : null;
  }

  private medida(text: string, bold: boolean, size: number): number {
    const fonte = bold ? this.bold : this.regular;
    try {
      return fonte.widthOfTextAtSize(text, size);
    } catch {
      return fonte.widthOfTextAtSize(text.replace(/[^\x20-\x7E]/g, "?"), size);
    }
  }

  private escrever(
    text: string,
    x: number,
    y: number,
    size: number,
    bold: boolean,
  ) {
    const fonte = bold ? this.bold : this.regular;
    try {
      this.page.drawText(text, { x, y, size, font: fonte, color: TEXT });
    } catch {
      this.page.drawText(text.replace(/[^\x20-\x7E]/g, "?"), {
        x,
        y,
        size,
        font: fonte,
        color: TEXT,
      });
    }
  }

  rodapes() {
    const pages = this.pdf.getPages();
    pages.forEach((page, indice) => {
      const marca = textoPdf(`Página ${indice + 1} de ${pages.length}`);
      const w = this.regular.widthOfTextAtSize(marca, 8);
      page.drawText(marca, {
        x: A4.w - this.margem.right - w,
        y: 16,
        size: 8,
        font: this.regular,
        color: MUTED,
      });
      if (!this.rodape) return;
      const maxW = this.largura - w - 8;
      page.drawText(this.corta(this.rodape, maxW, 7), {
        x: this.margem.left,
        y: 16,
        size: 7,
        font: this.regular,
        color: MUTED,
      });
    });
  }

  private corta(text: string, maxW: number, size: number): string {
    if (this.regular.widthOfTextAtSize(text, size) <= maxW) return text;
    let fim = text.length;
    while (
      fim > 1 &&
      this.regular.widthOfTextAtSize(`${text.slice(0, fim)}...`, size) > maxW
    ) {
      fim--;
    }
    return `${text.slice(0, fim)}...`;
  }
}
