/**
 * Como servir um anexo de ticket sem transformar o upload em execução.
 *
 * O arquivo foi enviado por alguém de fora, pelo portal público. Servi-lo de
 * volta é o momento em que um upload vira código rodando na nossa origem, se
 * feito sem cuidado. Três regras, e o motivo de cada uma:
 *
 * 1. **O `Content-Type` NUNCA é o que veio no upload.** `TicketAttachment.
 *    mimeType` guarda o que o navegador declarou — e o navegador mente. Aqui
 *    o tipo é derivado da EXTENSÃO, contra a mesma allowlist da entrada.
 *    Extensão desconhecida vira `application/octet-stream`.
 * 2. **`inline` só para imagem raster.** PNG/JPEG/GIF/WebP o navegador
 *    desenha e pronto. Qualquer outra coisa desce como `attachment`: um HTML
 *    ou SVG servido `inline` executaria script na nossa origem, com a sessão
 *    de quem abriu. PDF também desce — visualizador de PDF já foi vetor
 *    demais para valer a conveniência.
 * 3. **Cabeçalhos que neutralizam o resto.** `nosniff` impede o navegador de
 *    adivinhar um tipo melhor que o nosso; a CSP `default-src 'none'` +
 *    `sandbox` deixa qualquer conteúdo servido sem rede, sem script e sem
 *    origem; `no-store` mantém evidência fora de cache compartilhado.
 *
 * O caminho físico (`filePath`) NUNCA sai daqui. A rota recebe um id de
 * anexo; o disco é detalhe interno.
 *
 * Documentos do painel (Projetos, Onboarding) usam `documentDownloadHeaders`:
 * as mesmas regras, com uma exceção pedida pelo dono — PDF cujos bytes
 * confirmam o formato também abre na aba, porque o "Ver" desses documentos é
 * o uso principal (conta de luz, RG, contrato).
 */

import {
  isVerifiedRasterImage,
  SIGNATURE_HEAD_BYTES,
  verifySignature,
} from "./file-signature";

/** Extensão → tipo que NÓS declaramos. Espelha a allowlist de `attachments.ts`. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".csv": "text/csv",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

/**
 * Os únicos tipos que podem ser desenhados na página.
 *
 * Imagem raster não executa nada. SVG ficou de fora de propósito: é XML com
 * `<script>` dentro, e servi-lo `inline` seria XSS na nossa origem.
 */
const INLINE_SAFE = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

function extensionOf(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i < 0 ? "" : fileName.slice(i).toLowerCase();
}

/**
 * O tipo que a resposta declara. Derivado da extensão, nunca do que o
 * navegador disse no upload.
 */
export function safeContentType(fileName: string): string {
  return TYPE_BY_EXTENSION[extensionOf(fileName)] ?? "application/octet-stream";
}

/**
 * `inline` só para imagem raster CONFIRMADA; todo o resto baixa.
 *
 * `verifiedRaster` vem da conferência dos bytes no momento de servir (ver
 * `file-signature.ts`). O nome sozinho não basta: um arquivo gravado antes de
 * a verificação de conteúdo existir pode ter extensão de imagem e ser outra
 * coisa. Sem garantia, desce como download — a regra é "na dúvida, não abre".
 */
export function contentDisposition(
  fileName: string,
  verifiedRaster = false,
): string {
  const tipo = safeContentType(fileName);
  const modo =
    INLINE_SAFE.has(tipo) && verifiedRaster ? "inline" : "attachment";
  return dispositionHeader(modo, fileName);
}

function dispositionHeader(
  modo: "inline" | "attachment",
  fileName: string,
): string {
  // `filename*` (RFC 5987) preserva acento; `filename` simples é o fallback
  // de cliente antigo. As aspas são escapadas para o nome não poder fechar o
  // cabeçalho e injetar outro.
  const simples = fileName.replace(/["\\]/g, "_");
  return `${modo}; filename="${simples}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** `true` quando a tela pode mostrar prévia — a MESMA regra do `inline`. */
export function canPreview(fileName: string): boolean {
  return INLINE_SAFE.has(safeContentType(fileName));
}

/**
 * Cabeçalhos completos da resposta de download.
 *
 * Reunidos numa função só para que nenhuma rota sirva anexo esquecendo
 * metade da proteção.
 */
export function attachmentHeaders(
  fileName: string,
  byteLength: number,
  /** O conteúdo foi confirmado como imagem raster? Só então pode abrir. */
  verifiedRaster = false,
): Record<string, string> {
  return {
    "Content-Type": safeContentType(fileName),
    "Content-Disposition": contentDisposition(fileName, verifiedRaster),
    "Content-Length": String(byteLength),
    // O navegador não pode "corrigir" o tipo que declaramos.
    "X-Content-Type-Options": "nosniff",
    // Sem script, sem rede, sem origem — mesmo que algo escape das regras
    // acima, não tem de onde executar.
    "Content-Security-Policy": "default-src 'none'; sandbox",
    // Evidência de ticket não fica em cache compartilhado.
    "Cache-Control": "private, no-store",
  };
}

/**
 * Cabeçalhos de download de documento do painel (Projetos, Onboarding).
 *
 * Recebe o conteúdo e confere os bytes aqui mesmo, para nenhuma rota abrir
 * na aba algo que só o nome diz ser PDF ou imagem. Abre (`inline`): imagem
 * raster confirmada e PDF confirmado. Todo o resto desce como `attachment`,
 * com o tipo da extensão — o `mimeType` gravado no upload nunca é usado.
 *
 * O PDF vai sem a CSP: o `sandbox` faz o Chrome/Edge recusar o visualizador.
 * Continua protegido pelo `nosniff` + `application/pdf` (o navegador não o
 * trata como HTML), e o visualizador de PDF não roda na nossa origem.
 */
export function documentDownloadHeaders(
  fileName: string,
  content: Uint8Array,
): Record<string, string> {
  const head = content.subarray(0, SIGNATURE_HEAD_BYTES);
  const raster = isVerifiedRasterImage(fileName, head);
  const headers = attachmentHeaders(fileName, content.length, raster);

  const pdf =
    safeContentType(fileName) === "application/pdf" &&
    verifySignature(fileName, head).ok;
  if (!pdf) return headers;

  const pdfHeaders: Record<string, string> = {
    ...headers,
    "Content-Disposition": dispositionHeader("inline", fileName),
  };
  delete pdfHeaders["Content-Security-Policy"];
  return pdfHeaders;
}
