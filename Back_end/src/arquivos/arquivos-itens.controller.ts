/**
 * NestJS de arquivos pelo NÚCLEO (Feature-017.4b).
 *
 * Rotas `/api/painel/arquivos/itens/*`, liberadas a tenant SaaS
 * (`@TenantScoped`). Importa só o núcleo (`lib/arquivos/core`), que não alcança
 * nenhum efeito da agência. As rotas de arquivos da agência
 * (`arquivos.controller.ts`, com relatórios arquivados e documentação de
 * projeto) seguem iguais e não são liberadas.
 *
 * Plano: enviar passa por `withQuota` com a cota `storageMb` (medida no servidor
 * dentro da transação; o arquivo só chega ao disco depois da decisão); excluir
 * vale até em "só leitura" e libera espaço (D42). Registrado ANTES do
 * `ArquivosController`: o `:id` dele engoliria `itens`.
 */

import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  MAX_FILE_BYTES,
  createFileCore,
  deleteFileRowCore,
  deleteUpload,
  getFileForDownloadCore,
  listFilesCore,
  measureStorageMb,
  toMb,
} from "@backend/lib/arquivos/core";
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { TenantScoped } from "../platform/auth.guard";

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

async function autenticado() {
  const user = await getRequestPrincipal();
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

@Controller("api/painel/arquivos/itens")
export class ArquivosItensController {
  @TenantScoped()
  @Get()
  async listar() {
    await autenticado();
    return { files: await listFilesCore() };
  }

  @TenantScoped()
  @Post()
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_FILE_BYTES } }),
  )
  async enviar(@UploadedFile() file: ArquivoUpload | undefined) {
    const user = await autenticado();
    if (!file?.buffer?.length) throw new BadRequestError("Envie um arquivo.");
    const webFile = new File(
      [new Uint8Array(file.buffer)],
      file.originalname || "arquivo",
      { type: file.mimetype || "application/octet-stream" },
    );
    let savedPath: string | null = null;
    try {
      const created = await withQuota({
        operation: "files.upload",
        delta: toMb(webFile.size),
        measure: (tx, scope) => measureStorageMb(tx, scope.tenantId),
        write: async (tx) => {
          const r = await createFileCore(tx, webFile, user.id);
          savedPath = r.filePath;
          return r.file;
        },
      });
      return { file: created };
    } catch (err) {
      // A transação caiu depois de o arquivo ir ao disco: não deixa órfão.
      if (savedPath) await deleteUpload(savedPath);
      throw err;
    }
  }

  @TenantScoped()
  @Get(":id/download")
  async baixar(
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await autenticado();
    const file = await getFileForDownloadCore(id);
    if (!file) throw new NotFoundError("Arquivo não encontrado");
    // Tipo pela extensão, nosniff e CSP; a Nest não sobrescreve cabeçalho já definido.
    res.set(file.headers);
    return new StreamableFile(new Uint8Array(file.buffer));
  }

  @TenantScoped()
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await autenticado();
    const path = await withQuota({
      operation: "files.delete",
      write: (tx) => deleteFileRowCore(tx, id),
    });
    await deleteUpload(path);
    return { ok: true };
  }
}
