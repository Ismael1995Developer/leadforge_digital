import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getBudget, upsertBudget } from "@backend/lib/campanhas/repository";
import { budgetSchema } from "@backend/lib/campanhas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/campanhas/orcamento?clientId&year&month — orçamento do mês. */
export async function GET(req: NextRequest) {
  try {
    await requireAgencyAuth();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get("clientId")?.trim();
    const year = Number(searchParams.get("year"));
    const month = Number(searchParams.get("month"));
    if (!clientId || !Number.isFinite(year) || !Number.isFinite(month)) {
      return NextResponse.json(
        { error: "Informe clientId, year e month." },
        { status: 400 },
      );
    }
    const budget = await getBudget(clientId, year, month);
    return NextResponse.json({ budget });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT /api/painel/campanhas/orcamento — cria/atualiza o orçamento do mês. */
export async function PUT(req: NextRequest) {
  try {
    const user = await requireAgencyAuth();
    const body = await req.json();
    const parsed = budgetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const budget = await upsertBudget(parsed.data, user.id);
    return NextResponse.json({ budget });
  } catch (error) {
    return handleApiError(error);
  }
}
