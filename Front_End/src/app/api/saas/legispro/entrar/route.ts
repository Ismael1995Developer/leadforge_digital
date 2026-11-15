import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { buildLegisproOwnerEntry } from "@backend/lib/saas-legispro-bridge/owner-entry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PATH = "/api/saas/legispro/entrar";

/**
 * "Entrar com LeadForge" (Feature-033.D2): é o destino do link na tela de login
 * do LegisPro. Sem sessão da LeadForge, vai ao login daqui e volta; com sessão,
 * emite o link de acesso de uso único e leva o titular ao escritório. Qualquer
 * falha leva à página do plano, nunca a uma tela de erro crua.
 */
export async function GET(req: NextRequest) {
  const origin = authorizedRedirectOrigin(req.headers.get("host"));
  if (!origin) return new NextResponse(null, { status: 404 });
  const noStore = { "Cache-Control": "no-store" };

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(
      new URL(`/login?next=${encodeURIComponent(PATH)}`, origin),
      { status: 303, headers: noStore },
    );
  }
  try {
    const result = await buildLegisproOwnerEntry(session.user.id);
    if (result.ok) {
      return NextResponse.redirect(result.url, {
        status: 303,
        headers: noStore,
      });
    }
  } catch {
    // titular inválido ou erro: cai na página do plano
  }
  return NextResponse.redirect(
    new URL("/conta/plano?produto=erp_juridico&aviso=legispro", origin),
    { status: 303, headers: noStore },
  );
}
