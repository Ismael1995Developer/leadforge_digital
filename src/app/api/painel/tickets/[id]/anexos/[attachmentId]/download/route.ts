/**
 * GET /api/painel/tickets/[id]/anexos/[attachmentId]/download
 *
 * Baixa uma evidência anexada na abertura do ticket. Autenticado.
 *
 * A autorização é POR TICKET, nunca pelo anexo sozinho: a consulta casa o id
 * do anexo COM o `ticketId` da rota, e o ticket é conferido por tenant,
 * espaço ativo e soft delete (ver `getTicketAttachmentForDownload`). Trocar o
 * id na URL para o anexo de outro espaço ou de outro inquilino não alcança
 * nada — e a resposta é 404, não 403, porque um "proibido" já contaria que
 * aquele anexo existe em algum lugar.
 *
 * Os cabeçalhos vêm de `attachmentHeaders`, que é onde mora a regra de não
 * transformar upload de terceiro em execução na nossa origem. O caminho
 * físico do arquivo nunca aparece na resposta.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getTicketAttachmentForDownload } from "@backend/lib/tickets/repository";
import { attachmentHeaders } from "@backend/lib/tickets/attachment-serving";
import {
  SIGNATURE_HEAD_BYTES,
  isVerifiedRasterImage,
} from "@backend/lib/tickets/file-signature";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; attachmentId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireTicketsUser();
    const { id, attachmentId } = await params;

    const anexo = await getTicketAttachmentForDownload(id, attachmentId);
    if (!anexo) throw new NotFoundError("Anexo não encontrado");

    const buf = await readUpload(anexo.filePath);
    // O `inline` depende do CONTEÚDO, não do nome: um anexo gravado antes de
    // a verificação de assinatura existir pode ter extensão de imagem e ser
    // outra coisa. Sem confirmação, desce como download.
    const raster = isVerifiedRasterImage(
      anexo.fileName,
      new Uint8Array(buf.subarray(0, SIGNATURE_HEAD_BYTES)),
    );
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: attachmentHeaders(anexo.fileName, buf.length, raster),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
