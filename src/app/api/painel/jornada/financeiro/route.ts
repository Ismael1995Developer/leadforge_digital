import { NextRequest, NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getJornadaFinanceReport } from "@backend/lib/jornada/finance/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/painel/jornada/financeiro?from=YYYY-MM-DD&to=YYYY-MM-DD&userId=...
 * Relatório financeiro (custo/faturável/margem) do período — Administrador
 * Master apenas (Fase 9.3B hardening): o relatório sempre traz custo/hora
 * INDIVIDUAL em `byUser`/`totals`, o dado mais sensível do módulo — mesmo
 * nível de `requireMasterAdmin()` já usado pra observabilidade. Um admin
 * comum (não-master) recebe 403, nunca vê custo de ninguém.
 */
export async function GET(req: NextRequest) {
  try {
    await requireMasterAdmin();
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
