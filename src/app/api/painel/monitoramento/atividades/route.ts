/**
 * GET /api/painel/monitoramento/atividades — trilha de auditoria paginada.
 *
 * Append-only: não existe PUT nem DELETE aqui, nem em lugar nenhum da
 * aplicação. Ninguém edita ou apaga o próprio histórico; só a retenção
 * agendada remove, e apenas o que já passou do prazo.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { listActivities } from "@backend/lib/auditoria/repository";
import { parsePage, parseRange } from "@backend/lib/monitoramento/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const range = parseRange(req.nextUrl.searchParams);
    if ("error" in range) {
      return NextResponse.json({ error: range.error }, { status: 400 });
    }
    const { page, pageSize } = parsePage(req.nextUrl.searchParams);
    const q = req.nextUrl.searchParams;

    return NextResponse.json(
      await listActivities({
        tenantId: access.tenantId,
        from: range.from,
        to: range.to,
        userId: q.get("usuario") ?? undefined,
        space: q.get("espaco") ?? undefined,
        module: q.get("modulo") ?? undefined,
        type: q.get("evento") ?? undefined,
        result: q.get("resultado") ?? undefined,
        page,
        pageSize,
      }),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
