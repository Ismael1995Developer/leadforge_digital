import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getJornada } from "@backend/lib/jornada/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/painel/jornada?from=YYYY-MM-DD&to=YYYY-MM-DD&userId=...
 * Análise do período. Admin pode filtrar por colaborador (userId) ou ver todos;
 * colaborador é sempre travado na própria jornada.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireAuth();
    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    const requested = searchParams.get("userId") ?? "";

    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      return NextResponse.json(
        { error: "Parâmetros 'from' e 'to' (YYYY-MM-DD) são obrigatórios." },
        { status: 400 },
      );
    }

    // Colaborador só enxerga a si mesmo; admin: userId específico ou "" (todos).
    const userId = me.role === "admin" ? requested || undefined : me.id;

    const [start, end] = from <= to ? [from, to] : [to, from];
    const jornada = await getJornada(start, end, userId);
    return NextResponse.json({ jornada });
  } catch (error) {
    return handleApiError(error);
  }
}
