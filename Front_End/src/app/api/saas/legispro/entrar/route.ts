import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { buildLegisproOwnerEntry } from "@backend/lib/saas-legispro-bridge/owner-entry";
import { publicSocialProviders } from "@backend/lib/auth/social/providers";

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
    const login = new URL("/login", origin);
    login.searchParams.set("next", PATH);
    // Feature-076.8: "Continuar com o Google" no LegisPro. Só um provedor
    // ligado aqui passa adiante; qualquer outro valor é ignorado (o login
    // abre normal). Com sessão, `via` não muda nada: o acesso sai direto.
    const via = req.nextUrl.searchParams.get("via");
    if (via && publicSocialProviders(process.env).some((p) => p.key === via)) {
      login.searchParams.set("via", via);
    }
    return NextResponse.redirect(login, { status: 303, headers: noStore });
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
