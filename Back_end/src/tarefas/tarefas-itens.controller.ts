/**
 * NestJS de tarefas pelo NÚCLEO (Feature-017.4a).
 *
 * Rotas `/api/painel/tarefas/itens/*`, liberadas a tenant SaaS
 * (`@TenantScoped`). Importa só o núcleo de tarefa (`lib/tarefas/core`), que
 * não alcança nenhum efeito da agência — a trava estrutural confere. As rotas
 * de tarefa da agência (`tarefas.controller.ts`: cronômetro, recorrência,
 * projeto, ticket, horas) seguem iguais e não são liberadas.
 *
 * Plano: criar, editar, mover e excluir passam por `withQuota` com o módulo
 * `flow.projetos` (sem teto de quantidade; "só leitura" respeitado, D42).
 * Registrado ANTES do `TarefasController`: o `:id` dele engoliria `itens`.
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
} from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import {
  createTaskCore,
  getTaskBoardCore,
  getTaskCore,
  moveTaskCore,
  softDeleteTaskCore,
  updateTaskCore,
} from "@backend/lib/tarefas/core";
import {
  coreTaskCreateSchema,
  coreTaskMoveSchema,
  coreTaskUpdateSchema,
} from "@backend/lib/tarefas/core-validation";
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { TenantScoped } from "../platform/auth.guard";

async function autenticado() {
  const user = await getRequestPrincipal();
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

@Controller("api/painel/tarefas/itens")
export class TarefasItensController {
  @TenantScoped()
  @Get()
  async quadro(
    @Query("q") q?: string,
    @Query("assigneeId") assigneeId?: string,
  ) {
    await autenticado();
    return getTaskBoardCore({
      q: q?.trim() || undefined,
      assigneeId: assigneeId?.trim() || undefined,
    });
  }

  @TenantScoped()
  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    await autenticado();
    const input = coreTaskCreateSchema.parse(body);
    const task = await withQuota({
      operation: "projects.task.create",
      write: (tx) => createTaskCore(tx, input),
    });
    return { task };
  }

  @TenantScoped()
  @Get(":id")
  async ler(@Param("id") id: string) {
    await autenticado();
    const task = await getTaskCore(id);
    if (!task) throw new NotFoundError("Tarefa não encontrada");
    return { task };
  }

  @TenantScoped()
  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await autenticado();
    const input = coreTaskUpdateSchema.parse(body);
    const task = await withQuota({
      operation: "projects.task.update",
      write: (tx) => updateTaskCore(tx, id, input),
    });
    return { task };
  }

  @TenantScoped()
  @Patch(":id/mover")
  async mover(@Param("id") id: string, @Body() body: unknown) {
    await autenticado();
    const input = coreTaskMoveSchema.parse(body);
    const task = await withQuota({
      operation: "projects.task.update",
      write: (tx) => moveTaskCore(tx, id, input),
    });
    return { task };
  }

  @TenantScoped()
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await autenticado();
    await withQuota({
      operation: "projects.task.delete",
      write: (tx) => softDeleteTaskCore(tx, id),
    });
    return { ok: true };
  }
}
