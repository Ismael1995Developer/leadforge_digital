import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getJornada } from "@/lib/jornada/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/painel/jornada?from=YYYY-MM-DD&to=YYYY-MM-DD — análise do período. */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";

    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      return NextResponse.json(
        { error: "Parâmetros 'from' e 'to' (YYYY-MM-DD) são obrigatórios." },
        { status: 400 },
      );
    }

    const [start, end] = from <= to ? [from, to] : [to, from];
    const jornada = await getJornada(start, end);
    return NextResponse.json({ jornada });
  } catch (error) {
    return handleApiError(error);
  }
}
