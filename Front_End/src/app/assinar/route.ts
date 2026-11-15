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
  const session = await auth();
  const path = session?.user?.id ? "/conta/plano" : "/cadastro";
  return NextResponse.redirect(new URL(`${path}?${query}`, origin), 307);
}
