/**
 * NestJS do domínio CRM — pipelines e etapas (fase 8).
 *
 * Controller fino sobre `lib/crm/pipelines`. Leitura exige login; escrita
 * exige `requireTenantAdmin`, como nas rotas Next.
 *
 * Feature-017.3c-1: liberado a tenant SaaS (`@TenantScoped` nos 8 handlers).
 * No tenant SaaS, só o titular da conta (`owner`) configura funis e etapas;
 * membro comum só lê. A escrita respeita o plano (`assertPlanAllows`, D42).
 * Para a agência nada muda: escrita segue com `requireTenantAdmin`.
 *
 * Declarado ANTES do controller de negócios no módulo: `pipelines` e `etapas`
 * são caminhos estáticos e não podem cair em `:id` de negócio.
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
import { ForbiddenError, NotFoundError } from "@backend/lib/api";
import { requireTenantAuth } from "@backend/lib/auth-guard";
import {
  assertPlanAllows,
  type OperationKey,
} from "@backend/lib/saas-quota/with-quota";
import {
  createPipeline,
  createStage,
  deleteStage,
  getPipeline,
  listPipelines,
  reorderStages,
  updatePipeline,
  updateStage,
} from "@backend/lib/crm/pipelines/repository";
import {
  createPipelineSchema,
  createStageSchema,
  reorderStagesSchema,
  updatePipelineSchema,
  updateStageSchema,
} from "@backend/lib/crm/pipelines/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  isTenantOwner,
  requireTenantAdmin,
} from "@backend/lib/tenant/ownership";
import { TenantScoped } from "../platform/auth.guard";
import { usuarioAutenticado } from "./crm-auth";

/**
 * Quem configura funil. Agência: `requireTenantAdmin`, como antes. Tenant
 * SaaS: só o titular (`owner`) daquele tenant; depois, o plano.
 */
export async function gestorDoFunil(operation: OperationKey): Promise<void> {
  const auth = await requireTenantAuth();
  if (auth.kind === "agency") {
    await requireTenantAdmin();
    return;
  }
  if (!(await isTenantOwner(auth.user.id, auth.scope.tenantId))) {
    throw new ForbiddenError("Só o titular da conta configura funis.");
  }
  await assertPlanAllows(operation);
}

@Controller("api/painel/crm")
export class CrmPipelinesController {
  /** Pipelines do espaço ativo (+ etapas). */
  @TenantScoped()
  @Get("pipelines")
  async listar(@Query("includeInactive") includeInactive?: string) {
    await usuarioAutenticado();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const pipelines = await listPipelines(tenantId, space, {
      includeInactive: includeInactive === "1",
    });
    return { pipelines };
  }

  /** Cria um pipeline novo (admin). */
  @TenantScoped()
  @Post("pipelines")
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    await gestorDoFunil("crm.pipeline.create");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createPipelineSchema.parse(body);
    const pipeline = await createPipeline(tenantId, space, parsed);
    return { pipeline };
  }

  // `pipelines/:id/etapas/reordenar` e `pipelines/:id/etapas` têm mais
  // segmentos que `pipelines/:id`; não colidem, mas ficam antes por clareza.

  /** Reordena as etapas do pipeline (admin). */
  @TenantScoped()
  @Patch("pipelines/:id/etapas/reordenar")
  async reordenarEtapas(@Param("id") id: string, @Body() body: unknown) {
    await gestorDoFunil("crm.pipeline.update");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = reorderStagesSchema.parse(body);
    await reorderStages(tenantId, space, id, parsed.stageIds);
    return { ok: true };
  }

  /** Cria uma etapa no pipeline (admin). */
  @TenantScoped()
  @Post("pipelines/:id/etapas")
  @HttpCode(201)
  async criarEtapa(@Param("id") id: string, @Body() body: unknown) {
    await gestorDoFunil("crm.pipeline.create");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createStageSchema.parse(body);
    const stage = await createStage(tenantId, space, id, parsed);
    return { stage };
  }

  @TenantScoped()
  @Get("pipelines/:id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const pipeline = await getPipeline(tenantId, space, id);
    if (!pipeline) throw new NotFoundError("Pipeline não encontrado.");
    return { pipeline };
  }

  /** Renomear, reordenar, marcar padrão, ativar/arquivar (admin). */
  @TenantScoped()
  @Patch("pipelines/:id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await gestorDoFunil("crm.pipeline.update");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = updatePipelineSchema.parse(body);
    const pipeline = await updatePipeline(tenantId, space, id, parsed);
    return { pipeline };
  }

  /** Renomear, recolorir, marcar inicial, ativar/desativar etapa (admin). */
  @TenantScoped()
  @Patch("etapas/:id")
  async atualizarEtapa(@Param("id") id: string, @Body() body: unknown) {
    await gestorDoFunil("crm.pipeline.update");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = updateStageSchema.parse(body);
    const stage = await updateStage(tenantId, space, id, parsed);
    return { stage };
  }

  /** Só apaga etapa sem negócios (admin). */
  @TenantScoped()
  @Delete("etapas/:id")
  async apagarEtapa(@Param("id") id: string) {
    await gestorDoFunil("crm.pipeline.delete");
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    await deleteStage(tenantId, space, id);
    return { ok: true };
  }
}
