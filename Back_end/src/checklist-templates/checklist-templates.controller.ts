/**
 * NestJS do domínio checklist-templates (PR 6.1).
 *
 * Controllers finos sobre `lib/checklist-templates`. O AuthGuard global já
 * autenticou; NÃO chamar `requireAuth` de novo. Rotas Next em
 * `Front_End/src/app/api/painel/checklist-templates/**` ficam como reserva;
 * o desvio `API_NEST_PREFIXOS=/api/painel/checklist-templates` ativa o Nest.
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
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createChecklistTemplate,
  listChecklistTemplates,
  softDeleteChecklistTemplate,
  updateChecklistTemplate,
} from "@backend/lib/checklist-templates/repository";
import {
  checklistTemplateSchema,
  updateChecklistTemplateSchema,
} from "@backend/lib/checklist-templates/validation";

@Controller("api/painel/checklist-templates")
export class ChecklistTemplatesController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar(@Query("all") all?: string) {
    await this.usuarioAutenticado();
    const templates = await listChecklistTemplates({
      includeInactive: all === "1",
    });
    return { templates };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = checklistTemplateSchema.parse(body ?? {});
    const template = await createChecklistTemplate(parsed, user.id);
    return { template };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateChecklistTemplateSchema.parse(body ?? {});
    const template = await updateChecklistTemplate(id, parsed);
    return { template };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteChecklistTemplate(id);
    return { ok: true };
  }
}
