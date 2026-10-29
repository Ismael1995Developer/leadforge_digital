/**
 * NestJS do domínio modelos-contrato (PR 8.2).
 *
 * Controllers finos sobre `lib/contratos/template-*`. Rotas Next em
 * `api/painel/modelos-contrato/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/modelos-contrato` ativa o Nest.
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
} from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createTemplate,
  deleteTemplate,
  ensureDefaultTemplate,
  getTemplate,
  listTemplates,
  updateTemplate,
} from "@backend/lib/contratos/template-repository";
import {
  createTemplateSchema,
  updateTemplateSchema,
} from "@backend/lib/contratos/template-validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

@Controller("api/painel/modelos-contrato")
export class ModelosContratoController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar() {
    await this.usuarioAutenticado();
    await ensureDefaultTemplate();
    const templates = await listTemplates();
    return { templates };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = createTemplateSchema.parse(body ?? {});
    const template = await createTemplate(parsed);
    return { template };
  }

  @Get(":id")
  async ler(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const template = await getTemplate(id);
    if (!template) throw new NotFoundError("Modelo não encontrado");
    return { template };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = updateTemplateSchema.parse(body ?? {});
    const template = await updateTemplate(id, parsed);
    return { template };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteTemplate(id);
    return { ok: true };
  }
}
