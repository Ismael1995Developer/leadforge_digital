/**
 * Quais anexos o intake público solar aceita (SEC-008).
 *
 * O formulário pede conta de luz, foto do padrão e documento do cliente:
 * PDF ou imagem. O arquivo chega de fora, pelo servidor da Ultratech, e é
 * aberto depois por quem está logado no painel — por isso a extensão precisa
 * estar na lista E os primeiros bytes precisam confirmá-la
 * (`verifySignature`, a mesma conferência dos anexos de Tickets).
 */

import {
  SIGNATURE_HEAD_BYTES,
  verifySignature,
} from "@backend/lib/tickets/file-signature";

const ACCEPTED_EXTENSIONS = new Set([
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
]);

/** Extensão em minúsculas, limitada, para decidir e para o log. */
export function intakeFileExtension(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i < 0 ? "" : fileName.slice(i, i + 12).toLowerCase();
}

/** O anexo é PDF ou imagem de verdade? `head` são os primeiros bytes. */
export function isAcceptedIntakeDocument(
  fileName: string,
  head: Uint8Array,
): boolean {
  if (!ACCEPTED_EXTENSIONS.has(intakeFileExtension(fileName))) return false;
  return verifySignature(fileName, head).ok;
}

/** Os primeiros bytes do arquivo, o bastante para `verifySignature`. */
export async function readIntakeFileHead(file: File): Promise<Uint8Array> {
  return new Uint8Array(
    await file.slice(0, SIGNATURE_HEAD_BYTES).arrayBuffer(),
  );
}
