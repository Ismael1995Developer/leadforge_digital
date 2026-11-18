/**
 * NestJS do domínio tarefas (PR 7.8).
 *
 * Controllers finos sobre `lib/tarefas` (+ tags, link, follow-up comercial).
 * Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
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
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { requireAdmin } from "@backend/lib/auth-guard";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { completeDealFollowUp } from "@backend/lib/comercial/follow-up";
import { getActiveSpace, getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { resolveTimerExecutor } from "@backend/lib/tarefas/executor";
import { linkTaskToWorkItem } from "@backend/lib/tarefas/link";
import {
  addTrackedSeconds,
  createManualTimeEntry,
  createTask,
  getBoardWithTotals,
  getTask,
  listActiveSessions,
  moveTask,
  ownTimerSessionSpace,
  softDeleteTask,
  startTimerSession,
  stopTimerSession,
  updateTask,
} from "@backend/lib/tarefas/repository";
import {
  createTaskTag,
  listTaskTags,
} from "@backend/lib/tarefas/tags/repository";
import { createTaskTagSchema } from "@backend/lib/tarefas/tags/validation";
import type { Priority } from "@backend/lib/tarefas/types";
import {
  addTimeSchema,
  completeFollowUpSchema,
  createTaskSchema,
  manualTimeEntrySchema,
  moveTaskSchema,
  startTimerSchema,
  updateTaskSchema,
} from "@backend/lib/tarefas/validation";

const PRIORITIES = new Set<Priority>(["LOW", "MEDIUM", "HIGH", "URGENT"]);

const vinculoSchema = z
  .object({
    ticketId: z.string().trim().min(1).max(40).optional(),
    projectPlanId: z.string().trim().min(1).max(40).optional(),
  })
  .refine((v) => Boolean(v.ticketId) !== Boolean(v.projectPlanId), {
    message: "Informe exatamente um destino: chamado OU projeto.",
  });

@Controller("api/painel/tarefas")
export class TarefasController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async board(
    @Query("q") q?: string,
    @Query("clientId") clientId?: string,
    @Query("dealId") dealId?: string,
    @Query("priority") priorityParam?: string,
    @Query("closedAll") closedAllParam?: string,
  ) {
    await this.usuarioAutenticado();
    const priority =
      priorityParam && PRIORITIES.has(priorityParam as Priority)
        ? (priorityParam as Priority)
        : undefined;
    // Feature-045.5B: colunas finais só com os últimos 30 dias, a menos que
    // a tela peça tudo (`closedAll=1`, "Mostrar mais antigas" ou busca).
    const [{ board, closedTotals }, tagCatalog] = await Promise.all([
      getBoardWithTotals(
        {
          q: q?.trim() || undefined,
          clientId: clientId?.trim() || undefined,
          dealId: dealId?.trim() || undefined,
          priority,
        },
        { closedAll: closedAllParam === "1" },
      ),
      listTaskTags(),
    ]);
    return { board, tagCatalog, closedTotals };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createTaskSchema.parse(body ?? {});
    const space = await getActiveSpace();
    if (space.requireClientForOperationalTasks && !parsed.workContext) {
      throw new BadRequestError(
        "Selecione o contexto da tarefa (Interna, Comercial ou Cliente).",
      );
    }
    const task = await createTask(parsed, user.id);
    return { task };
  }

  @Get("tags")
  async listarTags() {
    await this.usuarioAutenticado();
    return { tags: await listTaskTags() };
  }

  @Post("tags")
  async criarTag(@Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = createTaskTagSchema.parse(body ?? {});
    return { tag: await createTaskTag(parsed) };
  }

  @Get("timers/ativos")
  async timersAtivos() {
    const user = await this.usuarioAutenticado();
    return {
      sessions: await listActiveSessions(undefined, {
        ownerUserId: user.id,
        ownerSpaces: await getAllowedSpaceIds(),
      }),
    };
  }

  @Post(":id/timer/start")
  @HttpCode(200)
  async timerStart(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = startTimerSchema.parse(body ?? {});
    const result = await startTimerSession(
      id,
      user.id,
      resolveTimerExecutor(user.via, parsed.executor),
    );
    return { ok: true, ...result };
  }

  @Post(":id/timer/stop")
  @HttpCode(200)
  async timerStop(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    // O próprio cronômetro pode estar em outro espaço (o dock lista os dois).
    const space = await ownTimerSessionSpace(
      id,
      user.id,
      await getAllowedSpaceIds(),
    );
    const result = await stopTimerSession(id, user.id, space ?? undefined);
    return { ok: true, ...result };
  }

  @Patch(":id/tempo")
  async tempoLegado(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = addTimeSchema.parse(body ?? {});
    const { addSeconds, executor, startedAt, endedAt, note, autoStopped } =
      parsed;
    const trackedSeconds = await addTrackedSeconds(id, addSeconds, {
      executor:
        user.via === "api-key"
          ? resolveTimerExecutor(user.via, executor)
          : executor,
      startedAt,
      endedAt,
      note,
      autoStopped,
      userId: user.id,
    });
    return { ok: true, trackedSeconds };
  }

  @Post(":id/tempo/manual")
  async tempoManual(@Param("id") id: string, @Body() body: unknown) {
    const me = await this.usuarioAutenticado();
    if (me.via === "api-key") {
      throw new ForbiddenError(
        "Chave de agente não lança hora manual — use o cronômetro.",
      );
    }
    const parsed = manualTimeEntrySchema.parse(body ?? {});
    const result = await createManualTimeEntry(id, parsed, {
      userId: me.id,
      isAdmin: me.role === "admin",
    });
    return { ok: true, ...result };
  }

  @Patch(":id/mover")
  async mover(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = moveTaskSchema.parse(body ?? {});
    await moveTask(id, parsed.status, parsed.position);
    return { ok: true };
  }

  @Post(":id/vinculo")
  @HttpCode(200)
  async vinculo(@Param("id") id: string, @Body() body: unknown) {
    const admin = await requireAdmin();
    const parsed = vinculoSchema.parse(body ?? {});
    const target = parsed.ticketId
      ? { ticketId: parsed.ticketId }
      : { projectPlanId: parsed.projectPlanId as string };
    const result = await linkTaskToWorkItem(id, target, {
      id: admin.id,
      name: admin.name,
    });
    return { ok: true, ...result };
  }

  @Post(":id/concluir-followup")
  @HttpCode(200)
  async concluirFollowup(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = completeFollowUpSchema.parse(body ?? {});
    return completeDealFollowUp(id, {
      result: parsed.result,
      nextFollowUpAt: parsed.nextFollowUpAt
        ? new Date(parsed.nextFollowUpAt)
        : undefined,
      nextFollowUpNote: parsed.nextFollowUpNote,
      userId: user.id,
    });
  }

  @Get(":id")
  async obter(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const task = await getTask(id);
    if (!task) throw new NotFoundError("Tarefa não encontrada");
    return { task };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateTaskSchema.parse(body ?? {});
    return { task: await updateTask(id, parsed) };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteTask(id);
    return { ok: true };
  }
}
