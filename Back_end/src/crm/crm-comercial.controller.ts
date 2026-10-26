/**
 * NestJS do domínio CRM — KPIs e metas comerciais.
 *
 * Controller fino sobre `lib/comercial` (kpis e metas). KPIs exigem login;
 * metas são admin (`requireTenantAdmin`), como nas rotas Next.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { BadRequestError } from "@backend/lib/api-errors";
import { getComercialKpis } from "@backend/lib/comercial/kpis";
import {
  deleteSalesGoal,
  listSalesGoals,
  salesGoalSchema,
  upsertSalesGoal,
} from "@backend/lib/comercial/metas";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { PERIODO_REGEX, usuarioAutenticado } from "./crm-auth";

@Controller("api/painel/crm")
export class CrmComercialController {
  /** `?period=AAAA-MM&assigneeId=` */
  @Get("kpis")
  async kpis(
    @Query("period") period?: string,
    @Query("assigneeId") assigneeId?: string,
  ) {
    await usuarioAutenticado();
    if (period && !PERIODO_REGEX.test(period)) {
      throw new BadRequestError("Período inválido (use AAAA-MM).");
    }
    const kpis = await getComercialKpis({
      period: period || undefined,
      assigneeId: assigneeId || undefined,
    });
    return { kpis };
  }

  /** `?period=AAAA-MM` (admin — define metas do time). */
  @Get("metas")
  async listarMetas(@Query("period") period?: string) {
    await requireTenantAdmin();
    if (!period || !PERIODO_REGEX.test(period)) {
      throw new BadRequestError("Informe period=AAAA-MM.");
    }
    const goals = await listSalesGoals(period);
    return { goals };
  }

  /** Cria ou atualiza a meta do período (admin). */
  @Post("metas")
  @HttpCode(201)
  async salvarMeta(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = salesGoalSchema.parse(body);
    const goal = await upsertSalesGoal(parsed, access.user.id);
    return { goal };
  }

  /** Remove a meta (admin). */
  @Delete("metas/:id")
  async apagarMeta(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteSalesGoal(id);
    return { ok: true };
  }
}
