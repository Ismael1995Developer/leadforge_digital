/**
 * NestJS do domínio papeis (PR 7.1) — catálogo TeamRole.
 *
 * Controllers finos sobre `lib/tarefas/papeis`. Escrita exige
 * `requireTenantAdmin` (como as rotas Next). Rotas Next em
 * `api/painel/papeis/**` foram removidas na Fase 11.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import {
  createTeamRole,
  createTeamRoleSchema,
  getTeamRole,
  listTeamRoles,
  softDeleteTeamRole,
  updateTeamRole,
  updateTeamRoleSchema,
} from "@backend/lib/tarefas/papeis";

@Controller("api/painel/papeis")
export class PapeisController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar() {
    await this.usuarioAutenticado();
    const roles = await listTeamRoles();
    return { roles };
  }

  @Post()
  async criar(@Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = createTeamRoleSchema.parse(body ?? {});
    const role = await createTeamRole(parsed);
    return { role };
  }

  @Get(":id")
  async obter(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const role = await getTeamRole(id);
    if (!role) throw new NotFoundError("Função não encontrada");
    return { role };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = updateTeamRoleSchema.parse(body ?? {});
    const role = await updateTeamRole(id, parsed);
    return { role };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await requireTenantAdmin();
    await softDeleteTeamRole(id);
    return { ok: true };
  }
}
