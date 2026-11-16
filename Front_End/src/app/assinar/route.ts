import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { resolveSignupProduct } from "@backend/lib/saas-signup/products";
import { parseSignupPlanChoice } from "@backend/lib/saas-signup/destination";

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

  const query = new URLSearchParams({ produto: product.productKey });
  if (choice) {
    query.set("plano", choice.plano);
    query.set("ciclo", choice.ciclo);
  }
  // Feature-036: o LegisPro vai para o checkout único (cadastro + pagamento
  // numa tela, plano já marcado), com ou sem sessão. O Flow segue como antes.
  if (product.productKey === "erp_juridico") {
    return NextResponse.redirect(new URL(`/checkout?${query}`, origin), 307);
  }
  const session = await auth();
  const path = session?.user?.id ? "/conta/plano" : "/cadastro";
  return NextResponse.redirect(new URL(`${path}?${query}`, origin), 307);
}
