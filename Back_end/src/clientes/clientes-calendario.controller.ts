/**
 * NestJS do domínio clientes — Calendário Editorial (fase 8).
 *
 * Controller fino sobre `lib/calendario-editorial` (posts, mídia, publicação).
 * As rotas estáticas sob `calendario/` (`planejamento/**`, `gerar-texto`)
 * pertencem a `clientes-planejamento` e `clientes-ia`, registrados ANTES
 * deste controller no módulo; aqui as curingas (`:postId`) ficam por último.
 *
 * `id` (clientId) está nas rotas de post/mídia só por simetria de URL; a
 * checagem real é por `postId` (como no Next), exceto `publicar`, que usa os dois.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import {
  addPostMedia,
  getPostMediaForDownload,
  removePostMedia,
} from "@backend/lib/calendario-editorial/media-repository";
import {
  createContentPost,
  deleteContentPost,
  listContentPosts,
  requestPublish,
  updateContentPost,
} from "@backend/lib/calendario-editorial/repository";
import {
  contentPostCreateSchema,
  contentPostUpdateSchema,
} from "@backend/lib/calendario-editorial/validation";
import { readUpload } from "@backend/lib/uploads/storage";
import {
  type ArquivoUpload,
  type Query_,
  paraWebFile,
  texto,
  usuarioAutenticado,
} from "./clientes.http";

// A lib valida por tipo (imagem 8MB, vídeo 100MB → 400 amigável); o teto do
// multer só protege a memória e acompanha o maior limite (vídeo).
const MEDIA_UPLOAD_LIMIT = 100 * 1024 * 1024;

@Controller("api/painel/clientes")
export class ClientesCalendarioController {
  /** Posts do mês (`?year=&month=`, padrão mês atual). */
  @Get(":id/calendario")
  async listar(@Param("id") id: string, @Query() query: Query_) {
    await usuarioAutenticado();
    const now = new Date();
    const year = Number(texto(query.year)) || now.getFullYear();
    const month = Number(texto(query.month)) || now.getMonth() + 1;
    const posts = await listContentPosts(id, year, month);
    return { posts };
  }

  @Post(":id/calendario")
  async criar(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const parsed = contentPostCreateSchema.parse(body);
    const post = await createContentPost(id, parsed);
    return { post };
  }

  @Patch(":id/calendario/:postId")
  async atualizar(@Param("postId") postId: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const parsed = contentPostUpdateSchema.parse(body);
    const post = await updateContentPost(postId, parsed);
    return { post };
  }

  @Delete(":id/calendario/:postId")
  async apagar(@Param("postId") postId: string) {
    await usuarioAutenticado();
    await deleteContentPost(postId);
    return { ok: true };
  }

  /** Publicação orgânica via N8N; `triggered: 0` = nenhuma automação ativa. */
  @Post(":id/calendario/:postId/publicar")
  @HttpCode(200)
  async publicar(@Param("id") id: string, @Param("postId") postId: string) {
    await usuarioAutenticado();
    return requestPublish(id, postId);
  }

  // ── Mídia do post (multipart / stream) ─────────────────────────────

  @Post(":id/calendario/:postId/midia")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MEDIA_UPLOAD_LIMIT } }),
  )
  async enviarMidia(
    @Param("postId") postId: string,
    @UploadedFile() file: ArquivoUpload | undefined,
  ) {
    await usuarioAutenticado();
    if (!file) throw new BadRequestError("Envie um arquivo.");
    const media = await addPostMedia(postId, paraWebFile(file));
    return { media };
  }

  @Get(":id/calendario/:postId/midia/:mediaId")
  async baixarMidia(@Param("mediaId") mediaId: string, @Res() res: Response) {
    await usuarioAutenticado();
    const media = await getPostMediaForDownload(mediaId);
    if (!media) throw new NotFoundError("Mídia não encontrada");
    const buf = await readUpload(media.filePath);
    // Envio direto dos bytes: `StreamableFile` falha no `instanceof` quando o
    // Nest 12 (ESM) roda sob `tsx` (CJS) e sai serializado em JSON (Bug-026).
    res
      .set({
        "Content-Type": media.mimeType,
        "Content-Length": String(buf.length),
        "Cache-Control": "private, max-age=3600",
      })
      .send(buf);
  }

  @Delete(":id/calendario/:postId/midia/:mediaId")
  async removerMidia(
    @Param("postId") postId: string,
    @Param("mediaId") mediaId: string,
  ) {
    await usuarioAutenticado();
    await removePostMedia(postId, mediaId);
    return { ok: true };
  }
}
