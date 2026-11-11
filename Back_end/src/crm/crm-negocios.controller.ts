/**
 * NestJS do CRM — negócios pelo NÚCLEO (Feature-017.3c-2).
 *
 * Rotas `/api/painel/crm/negocios/*`, liberadas a tenant SaaS
 * (`@TenantScoped`). Importa só o núcleo de negócio (`lib/crm/deals/core`),
 * que não alcança nenhum efeito da agência — a trava estrutural confere. As
 * rotas de negócio da agência (`crm-deals.controller.ts`, com proposta,
 * diagnóstico, aquisição, IA e e-mail) seguem iguais e não são liberadas.
 *
 * Cota e plano: criar e reabrir consomem `openDeals` (`withQuota` com a
 * contagem no servidor); editar, mover e excluir exigem o plano (D42: ganho e
 * perda liberam vaga; excluir vale até em "só leitura"). A trilha do negócio é
 * gravada depois do commit, no tenant do próprio negócio.
 *
 * Registrado ANTES do `CrmDealsController`: o `:id` dele engoliria
 * `negocios`.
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
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  countOpenDeals,
  createDealCore,
  getBoardCore,
  getDealCore,
  getDealTimelineCore,
  isReopening,
  listDealOptionsCore,
  moveDealCore,
  softDeleteDealCore,
  updateDealCore,
} from "@backend/lib/crm/deals/core";
import {
  coreDealCreateSchema,
  coreDealMoveSchema,
  coreDealUpdateSchema,
} from "@backend/lib/crm/deals/validation";
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { TenantScoped } from "../platform/auth.guard";
import { usuarioAutenticado } from "./crm-auth";

/** Mede `openDeals` dentro da transação do withQuota. */
const medirAbertos = (
  tx: Parameters<typeof countOpenDeals>[0],
  s: { tenantId: string; space: string },
) => countOpenDeals(tx, s.tenantId, s.space);

@Controller("api/painel/crm/negocios")
export class CrmNegociosController {
  @TenantScoped()
  @Get()
  async quadro(
    @Query("pipelineId") pipelineId?: string,
    @Query("q") q?: string,
  ) {
    await usuarioAutenticado();
    return getBoardCore({
      pipelineId: pipelineId?.trim() || undefined,
      q: q?.trim() || undefined,
    });
  }

  @TenantScoped()
  @Get("opcoes")
  async opcoes(@Query("q") q?: string) {
    await usuarioAutenticado();
    return { deals: await listDealOptionsCore(q?.trim() || undefined) };
  }

  @TenantScoped()
  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const user = await usuarioAutenticado();
    const input = coreDealCreateSchema.parse(body);
    const deal = await withQuota({
      operation: "crm.deal.create",
      measure: medirAbertos,
      write: (tx) => createDealCore(tx, input, user.id),
    });
    await logCommercialEvent({
      space: await getActiveSpaceId(),
      type: "deal.created",
      message: "Negócio criado",
      dealId: deal.id,
      userId: user.id,
    });
    return { deal };
  }

  @TenantScoped()
  @Get(":id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const deal = await getDealCore(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    return { deal };
  }

  @TenantScoped()
  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const input = coreDealUpdateSchema.parse(body);
    const deal = await withQuota({
      operation: "crm.deal.update",
      write: (tx) => updateDealCore(tx, id, input),
    });
    return { deal };
  }

  @TenantScoped()
  @Patch(":id/mover")
  async mover(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const input = coreDealMoveSchema.parse(body);
    // Sair de ganho/perda para uma etapa aberta volta a consumir a cota.
    const reabre = await isReopening(id, input.stageId);
    const result = await withQuota({
      operation: reabre ? "crm.deal.reopen" : "crm.deal.update",
      ...(reabre ? { measure: medirAbertos } : {}),
      write: (tx) => moveDealCore(tx, id, input),
    });
    if (result.changed) {
      await logCommercialEvent({
        space: await getActiveSpaceId(),
        type: "deal.stage_changed",
        message: "Etapa alterada",
        dealId: id,
        userId: user.id,
        metadata: { from: result.fromStageId, to: result.deal.stageId },
      });
    }
    return { deal: result.deal };
  }

  @TenantScoped()
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await usuarioAutenticado();
    await withQuota({
      operation: "crm.deal.delete",
      write: (tx) => softDeleteDealCore(tx, id),
    });
    return { ok: true };
  }

  @TenantScoped()
  @Get(":id/historico")
  async historico(@Param("id") id: string) {
    await usuarioAutenticado();
    return { events: await getDealTimelineCore(id) };
  }
}
