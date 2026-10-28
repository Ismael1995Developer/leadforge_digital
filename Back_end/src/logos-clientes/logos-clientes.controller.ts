/**
 * NestJS do domínio logos-clientes (PR 6.4).
 *
 * Controllers finos sobre `lib/clientLogos`. Rotas Next em
 * `api/painel/logos-clientes/**` foram removidas na Fase 11.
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
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createClientLogo,
  deleteClientLogo,
  listClientLogos,
  reorderClientLogos,
  updateClientLogo,
} from "@backend/lib/clientLogos/repository";

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

const updateSchema = z.object({
  nome: z.string().trim().min(1).max(120).optional(),
  active: z.boolean().optional(),
});

const reorderSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(100),
});

@Controller("api/painel/logos-clientes")
export class LogosClientesController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar() {
    await this.usuarioAutenticado();
    const logos = await listClientLogos();
    return { logos };
  }

  @Post()
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 2 * 1024 * 1024 } }),
  )
  async criar(
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body("nome") nome: unknown,
  ) {
    await this.usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError("Envie uma imagem.");
    }
    if (typeof nome !== "string" || !nome.trim()) {
      throw new BadRequestError("Informe o nome do cliente.");
    }
    const webFile = new File(
      [new Uint8Array(file.buffer)],
      file.originalname || "logo",
      { type: file.mimetype || "application/octet-stream" },
    );
    const logo = await createClientLogo(nome, webFile);
    return { logo };
  }

  @Post("reordenar")
  @HttpCode(200)
  async reordenar(@Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = reorderSchema.parse(body ?? {});
    await reorderClientLogos(parsed.ids);
    return { ok: true };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateSchema.parse(body ?? {});
    const logo = await updateClientLogo(id, parsed);
    return { logo };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await deleteClientLogo(id);
    return { ok: true };
  }
}
