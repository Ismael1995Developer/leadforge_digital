/**
 * NestJS do domínio onboarding (PR 8.1).
 *
 * Controllers finos sobre `lib/onboarding`. Rotas Next em
 * `api/painel/onboarding/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/onboarding` ativa o Nest.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  addOnboardingDocument,
  createOnboarding,
  getOnboarding,
  getOnboardingByDealId,
  getOnboardingDocumentForDownload,
} from "@backend/lib/onboarding/repository";
import { createOnboardingSchema } from "@backend/lib/onboarding/validation";
import { readUpload } from "@backend/lib/uploads/storage";

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

@Controller("api/painel/onboarding")
export class OnboardingController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createOnboardingSchema.parse(body ?? {});
    const submission = await createOnboarding(parsed, user.id);
    return { submission };
  }

  @Get("by-deal/:dealId")
  async porNegocio(@Param("dealId") dealId: string) {
    await this.usuarioAutenticado();
    const submission = await getOnboardingByDealId(dealId);
    return { submission };
  }

  @Get("documentos/:docId/download")
  async baixarDocumento(@Param("docId") docId: string) {
    await this.usuarioAutenticado();
    const found = await getOnboardingDocumentForDownload(docId);
    if (!found) throw new NotFoundError("Documento não encontrado");
    const buf = await readUpload(found.doc.filePath);
    // SEC-008: o `mimeType` gravado é o que o navegador declarou no upload;
    // servido `inline`, um HTML viraria página na origem do painel.
    return new StreamableFile(buf, {
      type: "application/octet-stream",
      disposition: `attachment; filename="${encodeURIComponent(found.doc.fileName)}"`,
      length: buf.length,
    });
  }

  @Post(":id/documentos")
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 15 * 1024 * 1024 } }),
  )
  async enviarDocumento(
    @Param("id") id: string,
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body("kind") kind: unknown,
  ) {
    await this.usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError("Arquivo ausente.");
    }
    const webFile = new File(
      [new Uint8Array(file.buffer)],
      file.originalname || "arquivo",
      { type: file.mimetype || "application/octet-stream" },
    );
    const document = await addOnboardingDocument(
      id,
      webFile,
      typeof kind === "string" ? kind : "",
    );
    return { document };
  }

  @Get(":id")
  async ler(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const submission = await getOnboarding(id);
    if (!submission) throw new NotFoundError("Onboarding não encontrado");
    return { submission };
  }
}
