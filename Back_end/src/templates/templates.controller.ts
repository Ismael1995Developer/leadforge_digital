/**
 * NestJS do domínio templates (PR 6.2).
 *
 * Controllers finos sobre `lib/templates`. Rotas Next em
 * `Front_End/src/app/api/painel/templates/**` ficam como reserva;
 * `API_NEST_PREFIXOS=/api/painel/templates` ativa o Nest.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createTemplate,
  duplicateTemplate,
  getTemplate,
  listTemplates,
  softDeleteTemplate,
  updateTemplate,
} from "@backend/lib/templates/repository";
import {
  createTemplateSchema,
  updateTemplateSchema,
} from "@backend/lib/templates/validation";
import type { TemplateListFilters } from "@backend/lib/templates/types";

@Controller("api/painel/templates")
export class TemplatesController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar(
    @Query("q") q?: string,
    @Query("category") category?: string,
    @Query("channel") channel?: string,
    @Query("favoriteOnly") favoriteOnly?: string,
    @Query("includeInactive") includeInactive?: string,
    @Query("sort") sortParam?: string,
  ) {
    await this.usuarioAutenticado();
    const sort: TemplateListFilters["sort"] =
      sortParam === "recent" || sortParam === "usage" || sortParam === "az"
        ? sortParam
        : undefined;
    const templates = await listTemplates({
      q: q?.trim() || undefined,
      category: category?.trim() || undefined,
      channel: channel?.trim() || undefined,
      favoriteOnly: favoriteOnly === "1",
      includeInactive: includeInactive === "1",
      sort,
    });
    return { templates };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createTemplateSchema.parse(body ?? {});
    const template = await createTemplate(parsed, user.id);
    return { template };
  }

  @Post(":id/duplicar")
  async duplicar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const template = await duplicateTemplate(id, user.id);
    return { template };
  }

  @Get(":id")
  async obter(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const template = await getTemplate(id);
    if (!template) throw new NotFoundError("Template não encontrado");
    return { template };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateTemplateSchema.parse(body ?? {});
    const template = await updateTemplate(id, parsed);
    return { template };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteTemplate(id);
    return { ok: true };
  }
}
