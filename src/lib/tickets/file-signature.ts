/**
 * O arquivo é mesmo o que o nome diz?
 *
 * MIME e extensão são declarações de quem envia — as duas mentem juntas sem
 * dificuldade. Esta camada olha os PRIMEIROS BYTES, que são estrutura do
 * formato e não metadado.
 *
 * O que ela resolve e o que NÃO resolve, para ninguém confiar demais:
 *
 * - Resolve: `.png` que na verdade é executável, script ou HTML. A assinatura
 *   não bate e o arquivo é recusado na entrada.
 * - NÃO resolve: um PNG legítimo com carga escondida em metadados, ou um
 *   formato cuja assinatura é fácil de forjar mantendo o conteúdo hostil.
 *   Contra isso vale a camada de SERVIÇO (`attachment-serving.ts`), que faz
 *   tudo que não é imagem raster descer como `attachment`, com CSP e nosniff.
 *
 * As duas camadas juntas é que dão a garantia. Nenhuma sozinha basta, e é por
 * isso que a imagem só ganha prévia `inline` quando a assinatura confirma que
 * ela é imagem de verdade.
 */

/** Uma assinatura: bytes esperados a partir de um deslocamento. */
interface Signature {
  offset: number;
  bytes: number[];
  /** Verificação extra para formatos com contêiner (RIFF, ISO-BMFF). */
  also?: (buf: Uint8Array) => boolean;
}

function ascii(texto: string): number[] {
  return [...texto].map((c) => c.charCodeAt(0));
}

/** Confere um trecho ASCII num deslocamento. */
function hasAscii(buf: Uint8Array, offset: number, texto: string): boolean {
  const esperado = ascii(texto);
  if (buf.length < offset + esperado.length) return false;
  return esperado.every((b, i) => buf[offset + i] === b);
}

/**
 * Extensão → assinaturas aceitas. Um formato pode ter mais de uma (JPEG tem
 * variantes de marcador; WebP e MP4 são contêineres).
 */
const SIGNATURES: Record<string, Signature[]> = {
  ".png": [
    { offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  ],
  ".jpg": [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  ".jpeg": [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  ".gif": [
    { offset: 0, bytes: ascii("GIF87a") },
    { offset: 0, bytes: ascii("GIF89a") },
  ],
  ".webp": [
    {
      offset: 0,
      bytes: ascii("RIFF"),
      // RIFF é contêiner genérico (também é WAV/AVI); o subtipo está em 8.
      also: (b) => hasAscii(b, 8, "WEBP"),
    },
  ],
  ".heic": [{ offset: 4, bytes: ascii("ftyp") }],
  ".pdf": [{ offset: 0, bytes: ascii("%PDF-") }],
  // DOCX/XLSX são ZIP — a assinatura só prova "é um zip", e isso basta aqui:
  // o arquivo desce como `attachment` de qualquer jeito.
  ".docx": [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  ".xlsx": [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  // DOC/XLS antigos: contêiner OLE2.
  ".doc": [{ offset: 0, bytes: [0xd0, 0xcf, 0x11, 0xe0] }],
  ".xls": [{ offset: 0, bytes: [0xd0, 0xcf, 0x11, 0xe0] }],
  ".mp4": [{ offset: 4, bytes: ascii("ftyp") }],
  ".mov": [{ offset: 4, bytes: ascii("ftyp") }],
  ".webm": [{ offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] }],
};

/**
 * Extensões de TEXTO. Não têm assinatura — qualquer byte é texto válido.
 *
 * Em vez de inventar uma, recusa-se o que É assinatura de outra coisa: um
 * `.txt` que começa com `MZ` é um executável renomeado, e isso dá para saber.
 */
const TEXT_EXTENSIONS = new Set([".txt", ".log", ".csv"]);

/** Assinaturas de coisas que nunca podem entrar, em nenhuma extensão. */
const FORBIDDEN: { label: string; sig: Signature }[] = [
  { label: "executável Windows", sig: { offset: 0, bytes: ascii("MZ") } },
  {
    label: "executável ELF",
    sig: { offset: 0, bytes: [0x7f, 0x45, 0x4c, 0x46] },
  },
  { label: "Mach-O", sig: { offset: 0, bytes: [0xcf, 0xfa, 0xed, 0xfe] } },
  { label: "classe Java", sig: { offset: 0, bytes: [0xca, 0xfe, 0xba, 0xbe] } },
  { label: "script com shebang", sig: { offset: 0, bytes: ascii("#!") } },
];

function matches(buf: Uint8Array, sig: Signature): boolean {
  if (buf.length < sig.offset + sig.bytes.length) return false;
  const ok = sig.bytes.every((b, i) => buf[sig.offset + i] === b);
  if (!ok) return false;
  return sig.also ? sig.also(buf) : true;
}

function extensionOf(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i < 0 ? "" : fileName.slice(i).toLowerCase();
}

export type SignatureVerdict =
  | { ok: true }
  | { ok: false; reason: "FORBIDDEN" | "MISMATCH" | "EMPTY"; message: string };

/**
 * O conteúdo confere com a extensão?
 *
 * Recebe só o começo do arquivo — 64 bytes bastam para toda assinatura aqui, e
 * ler o arquivo inteiro para conferir o cabeçalho seria desperdício.
 */
export function verifySignature(
  fileName: string,
  head: Uint8Array,
): SignatureVerdict {
  if (head.length === 0) {
    return { ok: false, reason: "EMPTY", message: `"${fileName}" está vazio.` };
  }

  // Executável sempre barra, mesmo que a extensão fosse aceita — é a checagem
  // que independe de o atacante ter escolhido bem o nome.
  for (const { label, sig } of FORBIDDEN) {
    if (matches(head, sig)) {
      return {
        ok: false,
        reason: "FORBIDDEN",
        message: `"${fileName}" tem conteúdo de ${label} e não pode ser enviado.`,
      };
    }
  }

  const ext = extensionOf(fileName);
  if (TEXT_EXTENSIONS.has(ext)) return { ok: true };

  const esperadas = SIGNATURES[ext];
  if (!esperadas) {
    // Extensão fora da allowlist: quem barra é `attachments.ts`, antes daqui.
    return {
      ok: false,
      reason: "MISMATCH",
      message: `"${fileName}" não é um tipo aceito.`,
    };
  }

  if (esperadas.some((sig) => matches(head, sig))) return { ok: true };

  return {
    ok: false,
    reason: "MISMATCH",
    message: `"${fileName}" não parece ser um ${ext.slice(1).toUpperCase()} de verdade. Reenvie o arquivo original.`,
  };
}

/** Quantos bytes do início bastam para decidir. */
export const SIGNATURE_HEAD_BYTES = 64;

/**
 * A imagem pode receber prévia `inline`?
 *
 * Só quando a ASSINATURA confirma imagem raster. `attachment-serving` decide
 * pelo nome; aqui a confirmação é pelo conteúdo, e é esta que vale para gravar
 * a decisão no upload. Sem a confirmação, o arquivo entra como download.
 */
export function isVerifiedRasterImage(
  fileName: string,
  head: Uint8Array,
): boolean {
  const ext = extensionOf(fileName);
  if (![".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)) return false;
  return verifySignature(fileName, head).ok;
}
