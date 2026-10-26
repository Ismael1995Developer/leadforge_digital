/**
 * NestJS do domínio CRM — pipelines e etapas (fase 8).
 *
 * Controller fino sobre `lib/crm/pipelines`. Leitura exige login; escrita
 * exige `requireTenantAdmin`, como nas rotas Next.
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
import { NotFoundError } from "@backend/lib/api";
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
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { usuarioAutenticado } from "./crm-auth";

@Controller("api/painel/crm")
export class CrmPipelinesController {
  /** Pipelines do espaço ativo (+ etapas). */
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
  @Post("pipelines")
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createPipelineSchema.parse(body);
    const pipeline = await createPipeline(tenantId, space, parsed);
    return { pipeline };
  }

  // `pipelines/:id/etapas/reordenar` e `pipelines/:id/etapas` têm mais
  // segmentos que `pipelines/:id`; não colidem, mas ficam antes por clareza.

  /** Reordena as etapas do pipeline (admin). */
  @Patch("pipelines/:id/etapas/reordenar")
  async reordenarEtapas(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = reorderStagesSchema.parse(body);
    await reorderStages(tenantId, space, id, parsed.stageIds);
    return { ok: true };
  }

  /** Cria uma etapa no pipeline (admin). */
  @Post("pipelines/:id/etapas")
  @HttpCode(201)
  async criarEtapa(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createStageSchema.parse(body);
    const stage = await createStage(tenantId, space, id, parsed);
    return { stage };
  }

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
  @Patch("pipelines/:id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = updatePipelineSchema.parse(body);
    const pipeline = await updatePipeline(tenantId, space, id, parsed);
    return { pipeline };
  }

  /** Renomear, recolorir, marcar inicial, ativar/desativar etapa (admin). */
  @Patch("etapas/:id")
  async atualizarEtapa(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = updateStageSchema.parse(body);
    const stage = await updateStage(tenantId, space, id, parsed);
    return { stage };
  }

  /** Só apaga etapa sem negócios (admin). */
  @Delete("etapas/:id")
  async apagarEtapa(@Param("id") id: string) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    await deleteStage(tenantId, space, id);
    return { ok: true };
  }
}
