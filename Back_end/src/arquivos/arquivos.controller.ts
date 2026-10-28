/**
 * NestJS do domínio arquivos (PR 7.3).
 *
 * Controllers finos sobre `lib/arquivos` + `lib/retencao` (relatórios
 * arquivados). Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import {
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createSpaceFile,
  deleteSpaceFile,
  getSpaceFileForDownload,
  listSpaceFiles,
} from "@backend/lib/arquivos/repository";
import {
  deleteArchivedReport,
  getArchivedReportHtml,
  listArchivedReports,
} from "@backend/lib/retencao/repository";

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

@Controller("api/painel/arquivos")
export class ArquivosController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar() {
    await this.usuarioAutenticado();
    const [files, reports] = await Promise.all([
      listSpaceFiles(),
      listArchivedReports(),
    ]);
    return { files, reports };
  }

  @Post()
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  async enviar(@UploadedFile() file: ArquivoUpload | undefined) {
    const user = await this.usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError("Envie um arquivo.");
    }
    const webFile = new File(
      [new Uint8Array(file.buffer)],
      file.originalname || "arquivo",
      { type: file.mimetype || "application/octet-stream" },
    );
    const created = await createSpaceFile(webFile, user.id);
    return { file: created };
  }

  @Get("files/:id/download")
  async baixar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const file = await getSpaceFileForDownload(id);
    if (!file) throw new NotFoundError("Arquivo não encontrado");
    return new StreamableFile(file.buffer, {
      type: file.mimeType || "application/octet-stream",
      disposition: `attachment; filename="${encodeURIComponent(file.fileName)}"`,
      length: file.buffer.length || file.size,
    });
  }

  @Delete("files/:id")
  async apagarArquivo(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await deleteSpaceFile(id);
    return { ok: true };
  }

  @Get(":id")
  @Header("Content-Type", "text/html; charset=utf-8")
  async relatorioHtml(@Param("id") id: string, @Res() res: Response) {
    await this.usuarioAutenticado();
    const report = await getArchivedReportHtml(id);
    if (!report) throw new NotFoundError("Relatório não encontrado");
    res.status(200).type("html").send(report.html);
  }

  @Delete(":id")
  async apagarRelatorio(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await deleteArchivedReport(id);
    return { ok: true };
  }
}
