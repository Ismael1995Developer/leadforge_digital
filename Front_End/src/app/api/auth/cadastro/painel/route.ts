import { NextResponse } from "next/server";

import { requireSessionAuth } from "@backend/lib/auth-guard";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { loadSignupHome } from "@backend/lib/saas-signup/provision";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/auth/cadastro/painel — estado do próprio cadastro, sem cota. */
export async function GET() {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }
  try {
    const me = await requireSessionAuth();
    const home = await loadSignupHome(me.id);
    if (!home) {
      return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
    }
    return NextResponse.json(home);
  } catch (error) {
    const status =
      error instanceof Error && "status" in error
        ? Number((error as { status?: number }).status)
        : 500;
    if (status === 401 || status === 403) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Acesso negado" },
        { status },
      );
    }
    return NextResponse.json(
      { error: "Não foi possível carregar o cadastro." },
      { status: 500 },
    );
  }
}
