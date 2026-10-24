/**
 * Anexos do ticket — regras de aceitação.
 *
 * O portal de abertura é PÚBLICO e sem autenticação. Isso decide o desenho:
 *
 * 1. Não existe endpoint de upload solto. Os arquivos sobem no MESMO POST que
 *    cria o ticket, como multipart. Um endpoint de upload anônimo separado
 *    seria uma porta para encher o volume sem nunca criar ticket nenhum.
 * 2. O tipo é conferido pelo MIME **e** pela extensão. Nenhum dos dois basta:
 *    o MIME vem do navegador e mente; a extensão é só texto no nome.
 * 3. Limites são baixos e explícitos. Vídeo pesado não tem infraestrutura
 *    aqui (sem transcodificação, sem CDN), então o limite dele é o mesmo dos
 *    demais — melhor recusar claro que aceitar e falhar no meio.
 *
 * O arquivo em si vai para o volume via `lib/uploads/storage`, que já
 * sanitiza nome, gera nome único e nunca serve estático. Nada de novo
 * armazenamento.
 */

/** Teto por arquivo. 10 MB cobre print, PDF e vídeo curto de celular. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Teto por ticket — evita 200 arquivos de 10 MB numa abertura só. */
export const MAX_ATTACHMENTS_PER_TICKET = 5;

/** Soma máxima de um envio. */
export const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

/**
 * Tipos aceitos: MIME → extensões válidas para ele.
 *
 * Allowlist, nunca blocklist: o conjunto do que é perigoso é aberto e muda;
 * o do que este formulário precisa é pequeno e fechado.
 */
const ACCEPTED: Record<string, string[]> = {
  // Imagem — o caso mais comum (print do erro).
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "image/heic": [".heic"],
  // Documento.
  "application/pdf": [".pdf"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    ".xlsx",
  ],
  "text/plain": [".txt", ".log"],
  "text/csv": [".csv"],
  // Vídeo curto de tela/celular.
  "video/mp4": [".mp4"],
  "video/quicktime": [".mov"],
  "video/webm": [".webm"],
};

/** Lista para o atributo `accept` do input, na ordem em que foi declarada. */
export const ACCEPT_ATTRIBUTE = Object.entries(ACCEPTED)
  .flatMap(([mime, exts]) => [mime, ...exts])
  .join(",");

/** Extensões aceitas, para a mensagem de erro dizer o que serve. */
export const ACCEPTED_EXTENSIONS = Object.values(ACCEPTED).flat();

export type AttachmentRejection =
  | { reason: "TYPE"; message: string }
  | { reason: "SIZE"; message: string }
  | { reason: "COUNT"; message: string }
  | { reason: "TOTAL"; message: string }
  | { reason: "EMPTY"; message: string };

export interface AttachmentCandidate {
  name: string;
  type: string;
  size: number;
}

function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
}

/**
 * Um arquivo passa? Devolve `null` quando sim, ou o motivo.
 *
 * A mensagem é escrita para o solicitante, não para o log: ela diz o que
 * fazer, não o que quebrou.
 */
export function rejectAttachment(
  file: AttachmentCandidate,
): AttachmentRejection | null {
  if (file.size <= 0) {
    return { reason: "EMPTY", message: `"${file.name}" está vazio.` };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    const mb = Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024);
    return {
      reason: "SIZE",
      message: `"${file.name}" passa de ${mb} MB. Comprima ou envie um trecho menor.`,
    };
  }
  const permitidas = ACCEPTED[file.type.toLowerCase()];
  const ext = extensionOf(file.name);
  // MIME e extensão precisam concordar. Só um dos dois seria fácil de forjar.
  if (!permitidas || !permitidas.includes(ext)) {
    return {
      reason: "TYPE",
      message: `"${file.name}" não é um tipo aceito. Use imagem, PDF, Word, Excel, texto ou vídeo curto.`,
    };
  }
  return null;
}

/** O conjunto todo passa? Confere quantidade, soma e cada arquivo. */
export function rejectAttachmentSet(
  files: AttachmentCandidate[],
): AttachmentRejection | null {
  if (files.length > MAX_ATTACHMENTS_PER_TICKET) {
    return {
      reason: "COUNT",
      message: `No máximo ${MAX_ATTACHMENTS_PER_TICKET} arquivos por ticket.`,
    };
  }
  const total = files.reduce((acc, f) => acc + f.size, 0);
  if (total > MAX_TOTAL_BYTES) {
    const mb = Math.round(MAX_TOTAL_BYTES / 1024 / 1024);
    return {
      reason: "TOTAL",
      message: `Os arquivos somam mais de ${mb} MB. Envie menos de uma vez.`,
    };
  }
  for (const f of files) {
    const rejeicao = rejectAttachment(f);
    if (rejeicao) return rejeicao;
  }
  return null;
}

/** Tamanho legível para a tela ("1,4 MB"). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
