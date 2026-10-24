/**
 * Anexos de e-mail automático guardados por referência (`EmailQueueAttachment`)
 * — lidos do volume de uploads só na hora do SMTP, tanto no envio imediato
 * quanto no worker da fila.
 */

import { readUpload } from "@backend/lib/uploads/storage";
import type { EmailQueueAttachment } from "./delivery-queue";
import type { EmailOptions } from "./sender";

/** Arquivo ausente lança — quem chama conta o envio como falha. */
export async function loadEmailAttachments(
  list: EmailQueueAttachment[] | undefined,
): Promise<EmailOptions["attachments"]> {
  if (!list?.length) return undefined;
  return Promise.all(
    list.map(async (a) => ({
      filename: a.filename,
      content: await readUpload(a.uploadPath),
      contentType: a.contentType,
    })),
  );
}
