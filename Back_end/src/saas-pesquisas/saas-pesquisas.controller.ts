/**
 * Pesquisas NPS do cliente SaaS (Feature-054.2): configuração, relatório,
 * comentários e exportação. Só Master com 2FA. Comentário é texto do cliente e
 * não vai para log nem trilha; a exportação grava só o formato e o filtro.
 */

import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { buildExportFile } from "@backend/lib/faturamento-horas/export";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  exportTable,
  listComments,
  listSurveys,
  loadNpsReport,
  reportQuerySchema,
  surveyPatchSchema,
  updateSurvey,
} from "@backend/lib/saas-nps/report";

function parseQuery(raw: Record<string, unknown>) {
  const parsed = reportQuerySchema.safeParse({
    ...(raw.de ? { from: raw.de } : {}),
    ...(raw.ate ? { to: raw.ate } : {}),
    ...(raw.produto ? { productKey: raw.produto } : {}),
    ...(raw.plano ? { packageCode: raw.plano } : {}),
  });
  if (!parsed.success) throw new BadRequestError("filtro inválido");
  return parsed.data;
}

@Controller("api/painel/saas/pesquisas")
export class SaasPesquisasController {
  @Get()
  async relatorio(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const q = parseQuery(query);
    const [report, surveys] = await Promise.all([
      loadNpsReport(prisma, q),
      listSurveys(prisma),
    ]);
    return { report, surveys };
  }

  @Get("comentarios")
  async comentarios(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const q = parseQuery(query);
    const page = Math.max(1, Number(query.pagina) || 1);
    return listComments(prisma, q, { skip: (page - 1) * 20, take: 20 });
  }

  @Get("exportar")
  async exportar(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const actor = await requireMasterAdmin();
    const q = parseQuery(query);
    const format = query.formato === "xlsx" ? "xlsx" : "csv";
    const identify = query.identificar === "1";
    const file = buildExportFile(
      await exportTable(prisma, q, identify),
      format,
      "nps",
      "NPS",
    );
    await recordActivity({
      tenantId: AGENCY_CRM_TENANT_ID,
      userId: actor.id,
      actorName: actor.name,
      space: AGENCY_CRM_SPACE,
      type: "REPORT_EXPORTED",
      module: "relatorios",
      entity: "SaasNps",
      changes: [
        { field: "formato", from: null, to: format },
        { field: "identificado", from: null, to: identify ? "sim" : "nao" },
      ],
    });
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      })
      .send(Buffer.from(file.body as ArrayBuffer));
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("pesquisa inexistente");
    }
    const parsed = surveyPatchSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const row = await updateSurvey(prisma, id, parsed.data);
    if (!row) throw new NotFoundError("pesquisa inexistente");
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.survey_changed",
      message: "Pesquisa NPS atualizada.",
      userId: actor.id,
      metadata: { surveyId: id },
    });
    return { ok: true };
  }
}
