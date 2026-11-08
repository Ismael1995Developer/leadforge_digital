import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getGoals, upsertGoals } from "@backend/lib/campanhas/repository";
import { goalsSchema } from "@backend/lib/campanhas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/campanhas/metas?clientId — metas de performance do cliente. */
export async function GET(req: NextRequest) {
  try {
    await requireAgencyAuth();
    const clientId = new URL(req.url).searchParams.get("clientId")?.trim();
    if (!clientId) {
      return NextResponse.json({ error: "Informe clientId." }, { status: 400 });
    }
    const goals = await getGoals(clientId);
    return NextResponse.json({ goals });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT /api/painel/campanhas/metas — cria/atualiza as metas do cliente. */
export async function PUT(req: NextRequest) {
  try {
    const user = await requireAgencyAuth();
    const body = await req.json();
    const parsed = goalsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const goals = await upsertGoals(parsed.data, user.id);
    return NextResponse.json({ goals });
  } catch (error) {
    return handleApiError(error);
  }
}
