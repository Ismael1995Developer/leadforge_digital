/**
 * NestJS do domínio marca (PR 6.3).
 *
 * Controllers finos sobre `lib/marca`. Exige admin (como a rota Next com
 * `requireAdmin`), sem chamar `requireAuth` de novo — o guard global já
 * autenticou. Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import { Body, Controller, Delete, Get, Put } from "@nestjs/common";
import { BadRequestError } from "@backend/lib/api";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  deleteLogo,
  getActiveLogo,
  upsertLogo,
} from "@backend/lib/marca/repository";

@Controller("api/painel/marca")
export class MarcaController {
  /** Admin de painel — chave de API nunca passa (paridade com requireAdmin). */
  private async adminDaSessao() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    if (user.via === "api-key" || user.role !== "admin") {
      throw new ForbiddenError();
    }
    return user;
  }

  @Get()
  async obter() {
    await this.adminDaSessao();
    const logoData = await getActiveLogo();
    return { hasLogo: !!logoData, logoData };
  }

  @Put()
  async gravar(@Body() body: { logoData?: string }) {
    await this.adminDaSessao();
    const logoData = body?.logoData;
    if (!logoData || typeof logoData !== "string") {
      throw new BadRequestError("Envie logoData (data URI base64).");
    }
    try {
      await upsertLogo(logoData);
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("Logo excede") ||
          error.message.includes("Formato inválido") ||
          error.message.includes("não é um arquivo real"))
      ) {
        throw new BadRequestError(error.message);
      }
      throw error;
    }
    return { ok: true };
  }

  @Delete()
  async apagar() {
    await this.adminDaSessao();
    await deleteLogo();
    return { ok: true };
  }
}
