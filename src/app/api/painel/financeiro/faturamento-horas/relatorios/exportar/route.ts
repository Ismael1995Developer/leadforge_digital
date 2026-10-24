import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { hourlyBillingScope } from "@backend/lib/faturamento-horas/repository";
import { getHourlyReport } from "@backend/lib/faturamento-horas/reports";
import {
  buildExportFile,
  reportTable,
} from "@backend/lib/faturamento-horas/export";
import {
  exportFormatSchema,
  reportFiltersSchema,
  reportSectionSchema,
} from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?secao=horas|projetos|chamados|clientes|estimado&formato=csv|xlsx&… */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const params = Object.fromEntries(req.nextUrl.searchParams);
    const { secao, formato, ...rest } = params;
    const section = reportSectionSchema.parse(secao);
    const format = exportFormatSchema.parse(formato || undefined);
    const filters = reportFiltersSchema.parse(rest);
    const report = await getHourlyReport(hourlyBillingScope(access), filters);
    const file = buildExportFile(
      reportTable(report, section),
      format,
      `relatorio-${section}-${report.periodStartDate}-${report.periodEndDate}`,
      section,
    );
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "REPORT_EXPORTED",
      module: "financeiro",
      entity: "HourlyReport",
      changes: [
        { field: "secao", from: null, to: section },
        { field: "formato", from: null, to: format },
        {
          field: "periodo",
          from: null,
          to: `${report.periodStartDate}..${report.periodEndDate}`,
        },
      ],
    });
    return new NextResponse(file.body, {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
