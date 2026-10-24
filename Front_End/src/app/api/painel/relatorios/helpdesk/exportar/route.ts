import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { normalizeRange } from "@backend/lib/relatorios/period";
import { helpdeskExportQuerySchema } from "@backend/lib/relatorios/validation";
import { loadHelpdeskSection } from "@backend/lib/relatorios/helpdesk-report";
import { resolveHelpdeskAccess } from "@backend/lib/relatorios/helpdesk-access";
import { helpdeskTable } from "@backend/lib/relatorios/helpdesk-export";
import { buildExportFile } from "@backend/lib/faturamento-horas/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/helpdesk/exportar?secao=…&formato=csv|xlsx&…
 * Mesmo read-model e mesmas permissões da tela; a exportação fica na
 * auditoria (quem, qual seção, formato e período — nunca o conteúdo).
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireTicketsUser();
    const parsed = helpdeskExportQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { secao, formato, from, to, ...rest } = parsed.data;
    const { ctx, access } = await resolveHelpdeskAccess(me, secao);
    const range = normalizeRange(from, to);
    const result = await loadHelpdeskSection(
      secao,
      ctx,
      { ...rest, ...range },
      access,
    );
    const file = buildExportFile(
      helpdeskTable(result, {
        canSeeCost: access.finance?.canSeeCost ?? false,
      }),
      formato,
      `helpdesk-${secao}-${range.from}-${range.to}`,
      secao,
    );
    await recordActivity({
      tenantId: ctx.tenantId,
      userId: me.id,
      actorName: me.name ?? null,
      space: ctx.space.id,
      type: "REPORT_EXPORTED",
      module: "relatorios",
      entity: "HelpdeskReport",
      changes: [
        { field: "secao", from: null, to: secao },
        { field: "formato", from: null, to: formato },
        { field: "periodo", from: null, to: `${range.from}..${range.to}` },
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
