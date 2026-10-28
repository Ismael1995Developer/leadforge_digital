/**
 * NestJS do domínio planejamentos (PR 8.x) — área Projetos (MyFamily).
 *
 * Controllers finos sobre `lib/planejamentos`: listagem/detalhe, criação,
 * modelos, etapas, cancelamento/reativação, aprovação do planejamento,
 * riscos, dependências, portal e vínculos. A regra de negócio continua no
 * `lib`; aqui só ficam guard, validação Zod e o formato de resposta. Rotas
 * Next em `api/painel/planejamentos/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/planejamentos` ativa o Nest.
 *
 * Guards iguais aos do Next: `requireAdmin` (admin de painel),
 * `requireTenantAdmin` (modelos) e autenticado simples (listagem, detalhe,
 * aprovar, faltou-algo — o `AuthGuard` global já cobre o 401).
 *
 * Ordem das rotas importa: as estáticas (`opcoes`, `templates`) vêm antes
 * das parametrizadas por `:id`.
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
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { ZodType } from "zod";
import { ZodError } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { requireAdmin } from "@backend/lib/auth-guard";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  createProjectDependency,
  createProjectRisk,
  deleteProjectDependency,
  deleteProjectRisk,
  updatePlanningDefinition,
} from "@backend/lib/planejamentos/planning-lifecycle-repository";
import { requestPlanningApproval } from "@backend/lib/planejamentos/planning-approval";
import {
  approveProjectPlan,
  cancelProjectPlan,
  classifyProjectTask,
  completeProjectPlanStage,
  deleteCancelledProjectPlan,
  initializeProjectPlanStages,
  reactivateProjectPlan,
  requestMoreWorkOnProjectPlan,
  revertProjectPlanStage,
} from "@backend/lib/planejamentos/repository";
import { StageGateBlockedError } from "@backend/lib/planejamentos/stage-flow";
import {
  createProjectTemplate,
  deleteProjectTemplate,
  getProjectTemplate,
  listProjectTemplates,
  projectTemplateLimits,
  updateProjectTemplate,
} from "@backend/lib/planejamentos/templates-repository";
import {
  advanceStageSchema,
  cancelProjectSchema,
  classifyProjectTaskSchema,
  createProjectDependencySchema,
  createProjectRiskSchema,
  createProjectWorkspaceSchema,
  linkMeetingSchema,
  projectListQuerySchema,
  projectTemplateSchema,
  requestPlanningApprovalSchema,
  revertStageSchema,
  ticketPortalVisibilitySchema,
  updatePlanningDefinitionSchema,
  updateProjectPlanClientSchema,
} from "@backend/lib/planejamentos/validation";
import {
  createProjectFromWorkspace,
  getProjectCreateOptions,
  getProjectWorkspaceDetail,
  linkMeetingToProject,
  listLinkableMeetings,
  listProjectWorkspace,
  requireProjectWorkspaceSpace,
  setProjectTicketPortalVisibility,
  updateProjectPlanClient,
} from "@backend/lib/planejamentos/workspace-repository";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

type Query_ = Record<string, unknown>;

/** Valor de query string só quando for um texto (ignora `?a=1&a=2`). */
function texto(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/**
 * Zod `.parse()`; em falha, a rota responde 400 com a PRIMEIRA mensagem do
 * schema (como as rotas Next de modelos, cancelar e voltar-etapa). Sem
 * isto, o `ZodError` cru viraria só "Dados inválidos." no filtro global.
 */
function parseComMensagem<T>(
  schema: ZodType<T>,
  dados: unknown,
  padrao: string,
): T {
  try {
    return schema.parse(dados ?? {});
  } catch (e) {
    if (e instanceof ZodError) {
      throw new BadRequestError(e.issues[0]?.message ?? padrao);
    }
    throw e;
  }
}

@Controller("api/painel/planejamentos")
export class PlanejamentosController {
  /** Usuário autenticado (sessão ou chave de API) — mesmo `requireAuth` do Next. */
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  // ── Coleção ────────────────────────────────────────────────────────

  /** ?filtro=ALL|PLANNING|DEVELOPMENT|QA|BETA|WARRANTY|COMPLETED. */
  @Get()
  async listar(@Query() query: Query_) {
    await this.usuarioAutenticado();
    const filtro = texto(query.filtro);
    const parsed = parseComMensagem(
      projectListQuerySchema,
      filtro === undefined ? {} : { filtro },
      "Filtro inválido.",
    );
    return listProjectWorkspace(parsed.filtro);
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const me = await requireAdmin();
    const parsed = createProjectWorkspaceSchema.parse(body ?? {});
    const plan = await createProjectFromWorkspace(parsed, me.id);
    return { plan };
  }

  // ── Estáticas (antes de `:id`) ─────────────────────────────────────

  @Get("opcoes")
  async opcoes() {
    await requireAdmin();
    const options = await getProjectCreateOptions();
    return { options };
  }

  @Get("templates")
  async listarModelos(@Query() query: Query_) {
    await requireTenantAdmin();
    const onlyActive = texto(query.ativos) === "1";
    const templates = await listProjectTemplates({ onlyActive });
    const limits = await projectTemplateLimits();
    return { templates, ...limits };
  }

  @Post("templates")
  @HttpCode(201)
  async criarModelo(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = parseComMensagem(
      projectTemplateSchema,
      body,
      "Dados inválidos.",
    );
    const template = await createProjectTemplate(parsed, access.user.id);
    return { template };
  }

  @Get("templates/:id")
  async lerModelo(@Param("id") id: string) {
    await requireTenantAdmin();
    const template = await getProjectTemplate(id);
    if (!template) throw new NotFoundError("Modelo não encontrado.");
    return { template };
  }

  @Put("templates/:id")
  async atualizarModelo(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = parseComMensagem(
      projectTemplateSchema,
      body,
      "Dados inválidos.",
    );
    const template = await updateProjectTemplate(id, parsed, access.user.id);
    return { template };
  }

  @Delete("templates/:id")
  async apagarModelo(@Param("id") id: string) {
    const access = await requireTenantAdmin();
    await deleteProjectTemplate(id, access.user.id);
    return { ok: true };
  }

  // ── Projeto por id ─────────────────────────────────────────────────

  @Get(":id")
  async detalhe(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const detail = await getProjectWorkspaceDetail(id);
    if (!detail) throw new NotFoundError("Projeto não encontrado");
    return { detail };
  }

  /** Exclui projeto CANCELADO (lógica); não cancelado → 409 no service. */
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    await deleteCancelledProjectPlan(id, me.id);
    return { ok: true };
  }

  @Post(":id/aprovar")
  @HttpCode(200)
  async aprovar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const plan = await approveProjectPlan(id, user.id);
    return { plan };
  }

  /**
   * Conclui a etapa atual e inicia a próxima. Gate (C2.2): tarefa obrigatória
   * aberta → 409 com `code` e `remainingRequiredTasks`, igual ao Next.
   */
  @Post(":id/avancar-etapa")
  @HttpCode(200)
  async avancarEtapa(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const parsed = advanceStageSchema.parse(body ?? {});
    try {
      const result = await completeProjectPlanStage(
        id,
        parsed.stageCode,
        me.id,
      );
      return {
        plan: result.plan,
        completedCode: result.completedCode,
        startedCode: result.startedCode,
        warrantyStartedAt: result.warrantyStartedAt
          ? result.warrantyStartedAt.toISOString()
          : null,
      };
    } catch (error) {
      if (error instanceof StageGateBlockedError) {
        res.status(409);
        return {
          error: error.message,
          code: error.code,
          remainingRequiredTasks: error.remainingRequiredTasks,
        };
      }
      throw error;
    }
  }

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const parsed = parseComMensagem(
      cancelProjectSchema,
      body,
      "Dados inválidos para cancelar.",
    );
    const result = await cancelProjectPlan(id, parsed.reason, me.id);
    return {
      cancelledAt: result.cancelledAt.toISOString(),
      cancelledTaskCount: result.cancelledTaskCount,
    };
  }

  @Patch(":id/cliente")
  async trocarCliente(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireAdmin();
    const parsed = updateProjectPlanClientSchema.parse(body ?? {});
    const client = await updateProjectPlanClient(id, parsed.clientId, me.id);
    return { client };
  }

  @Post(":id/dependencias")
  @HttpCode(201)
  async criarDependencia(@Param("id") id: string, @Body() body: unknown) {
    await requireAdmin();
    const parsed = createProjectDependencySchema.parse(body ?? {});
    const dependency = await createProjectDependency(id, parsed);
    return { dependency };
  }

  @Delete(":id/dependencias/:dependencyId")
  async apagarDependencia(
    @Param("id") id: string,
    @Param("dependencyId") dependencyId: string,
  ) {
    await requireAdmin();
    await deleteProjectDependency(id, dependencyId);
    return { ok: true };
  }

  /** `{ internalRelease: true }` libera projeto interno (sem Client). */
  @Post(":id/enviar-aprovacao-planejamento")
  @HttpCode(200)
  async enviarAprovacaoPlanejamento(
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireAdmin();
    const parsed = requestPlanningApprovalSchema.parse(body ?? {});
    const result = await requestPlanningApproval(id, user.id, {
      internalRelease: parsed.internalRelease === true,
    });
    // Token público NUNCA volta na resposta do painel.
    return { approvalId: result.approvalId, emailSent: result.emailSent };
  }

  @Post(":id/faltou-algo")
  @HttpCode(200)
  async faltouAlgo(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const plan = await requestMoreWorkOnProjectPlan(id, user.id);
    return { plan };
  }

  @Post(":id/inicializar-etapas")
  @HttpCode(200)
  async inicializarEtapas(@Param("id") id: string) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    return initializeProjectPlanStages(id, me.id);
  }

  @Patch(":id/planejamento")
  async atualizarPlanejamento(@Param("id") id: string, @Body() body: unknown) {
    await requireAdmin();
    const parsed = updatePlanningDefinitionSchema.parse(body ?? {});
    return updatePlanningDefinition(id, parsed);
  }

  @Patch(":id/portal")
  async portal(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireAdmin();
    const parsed = ticketPortalVisibilitySchema.parse(body ?? {});
    const portal = await setProjectTicketPortalVisibility(
      id,
      parsed.visible,
      me.id,
    );
    return { portal };
  }

  @Post(":id/reativar")
  @HttpCode(200)
  async reativar(@Param("id") id: string) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    await reactivateProjectPlan(id, me.id);
    return { ok: true };
  }

  @Get(":id/reunioes")
  async reunioesVinculaveis(@Param("id") id: string) {
    await requireAdmin();
    const meetings = await listLinkableMeetings(id);
    return { meetings };
  }

  @Post(":id/reunioes")
  @HttpCode(200)
  async vincularReuniao(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireAdmin();
    const parsed = linkMeetingSchema.parse(body ?? {});
    return linkMeetingToProject(id, parsed.meetingId, me.id);
  }

  @Post(":id/riscos")
  @HttpCode(201)
  async criarRisco(@Param("id") id: string, @Body() body: unknown) {
    await requireAdmin();
    const parsed = createProjectRiskSchema.parse(body ?? {});
    const risk = await createProjectRisk(id, parsed);
    return { risk };
  }

  @Delete(":id/riscos/:riskId")
  async apagarRisco(@Param("id") id: string, @Param("riskId") riskId: string) {
    await requireAdmin();
    await deleteProjectRisk(id, riskId);
    return { ok: true };
  }

  @Patch(":id/tarefas/:taskId")
  async classificarTarefa(
    @Param("id") id: string,
    @Param("taskId") taskId: string,
    @Body() body: unknown,
  ) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const parsed = classifyProjectTaskSchema.parse(body ?? {});
    const task = await classifyProjectTask(
      { projectPlanId: id, taskId, ...parsed },
      me.id,
    );
    return { task };
  }

  @Post(":id/voltar-etapa")
  @HttpCode(200)
  async voltarEtapa(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const parsed = parseComMensagem(
      revertStageSchema,
      body,
      "Dados inválidos para voltar.",
    );
    return revertProjectPlanStage(id, parsed.stageCode, parsed.reason, me.id);
  }
}
