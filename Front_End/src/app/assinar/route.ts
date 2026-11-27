import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { resolveSignupProduct } from "@backend/lib/saas-signup/products";
import {
  parseSignupPlanChoice,
  publicPlanCode,
} from "@backend/lib/saas-signup/destination";
import { trackReferralClick } from "@backend/lib/saas-referral/click";
import {
  REFERRAL_COOKIE,
  referralCookieOptions,
} from "@backend/lib/saas-referral/cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /assinar?produto=&plano=&ciclo= (Feature-033.B2).
 *
 * ROTA PÚBLICA POR DECISÃO: só redireciona. Os botões "Assinar" do site e da
 * landing do LegisPro (outro domínio, sem enxergar a sessão daqui) apontam para
 * cá, e o servidor decide:
 * - com sessão → `/conta/plano?...` (contratar, sem novo cadastro);
 * - sem sessão → `/cadastro?...`.
 * Só passam produto, plano e ciclo de listas fechadas; o resto é descartado e o
 * preço nunca viaja (o servidor cota de novo ao contratar).
 */
export async function GET(req: NextRequest) {
  const origin = authorizedRedirectOrigin(req.headers.get("host"));
  if (!origin) return new NextResponse(null, { status: 404 });

  const params = req.nextUrl.searchParams;
  const product = resolveSignupProduct(params.get("produto"));
  if (!product.ok) return new NextResponse(null, { status: 404 });
  const choice = parseSignupPlanChoice(
    `${params.get("plano") ?? ""}.${params.get("ciclo") ?? ""}`,
  );

  // Feature-038.1: `?ref=` válido e ativo vira cookie de 30 dias (definido
  // aqui, no servidor) e conta um acesso. Código desconhecido é ignorado.
  const ref = await trackReferralClick(params.get("ref"));
  const withReferral = (response: NextResponse) => {
    if (ref) {
      response.cookies.set(
        REFERRAL_COOKIE,
        ref,
        referralCookieOptions(origin.startsWith("https://")),
      );
    }
    return response;
  };

  const query = new URLSearchParams({ produto: product.productKey });
  // Feature-038.3: `?cupom=` segue para a tela de contratar (que mostra a
  // prévia); o servidor revalida ao contratar. Só o formato é aceito aqui.
  const cupom = params.get("cupom");
  if (cupom && /^[A-Za-z0-9_-]{3,40}$/.test(cupom)) {
    query.set("cupom", cupom.toUpperCase());
  }
  if (choice) {
    query.set("plano", publicPlanCode(choice.plano));
    query.set("ciclo", choice.ciclo);
  }
  // Feature-036: o LegisPro vai para o checkout único (cadastro + pagamento
  // numa tela, plano já marcado), com ou sem sessão. O Flow segue como antes.
  if (product.productKey === "erp_juridico") {
    return withReferral(
      NextResponse.redirect(new URL(`/checkout?${query}`, origin), 307),
    );
  }
  const session = await auth();
  const path = session?.user?.id ? "/conta/plano" : "/cadastro";
  return withReferral(
    NextResponse.redirect(new URL(`${path}?${query}`, origin), 307),
  );
}
