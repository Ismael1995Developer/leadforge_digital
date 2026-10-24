import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  getBillingRun,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";
import {
  billingRunTable,
  buildExportFile,
} from "@backend/lib/faturamento-horas/export";
import { exportFormatSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET ?formato=csv|xlsx — linhas congeladas do fechamento. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const format = exportFormatSchema.parse(
      req.nextUrl.searchParams.get("formato") ?? undefined,
    );
    const run = await getBillingRun(hourlyBillingScope(access), id);
    const file = buildExportFile(
      billingRunTable(run),
      format,
      `fechamento-${run.periodStartDate}-${run.periodEndDate}-${run.id.slice(-6)}`,
      "Fechamento",
    );
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "REPORT_EXPORTED",
      module: "financeiro",
      entity: "BillingRun",
      entityId: run.id,
      changes: [{ field: "formato", from: null, to: format }],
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
