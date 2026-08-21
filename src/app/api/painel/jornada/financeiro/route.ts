import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getJornadaFinanceReport } from "@/lib/jornada/finance/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/painel/jornada/financeiro?from=YYYY-MM-DD&to=YYYY-MM-DD&userId=...
 * Relatório financeiro (custo/faturável/margem) do período — admin/master
 * admin apenas (custo/hora e valor faturável são dado financeiro sensível,
 * nunca exposto ao colaborador comum; ver auditoria Fase 9.3B "PERMISSÕES").
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    const userId = searchParams.get("userId") ?? undefined;

    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      return NextResponse.json(
        { error: "Parâmetros 'from' e 'to' (YYYY-MM-DD) são obrigatórios." },
        { status: 400 },
      );
    }

    const [start, end] = from <= to ? [from, to] : [to, from];
    const report = await getJornadaFinanceReport(start, end, userId);
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
