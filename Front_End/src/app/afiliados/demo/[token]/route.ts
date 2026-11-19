/**
 * GET /afiliados/demo/[token] — link pessoal de demonstração do afiliado
 * (Feature-047.4).
 *
 * ROTA PÚBLICA POR DECISÃO: quem abre é o afiliado, sem conta na LeadForge.
 * O servidor confere a liberação (existe, não revogada, não vencida, afiliado
 * ativo) e redireciona para a entrada de demonstração do LegisPro com um token
 * de uso único (60 s). Limite por IP; o token do link só existe em hash no
 * banco; nada de token em log; resposta sem cache. Referer: vale a política
 * global (`next.config.ts`, só a origem entre sites), e num redirecionamento o
 * Referer é o da página onde o link foi clicado, nunca esta URL com o token.
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { getClientIp } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import { enterAffiliateDemo } from "@backend/lib/saas-referral/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEM_CACHE = { "Cache-Control": "no-store" };

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const origin = authorizedRedirectOrigin(req.headers.get("host"));
  if (!origin) return new NextResponse(null, { status: 404 });
  const indisponivel = (motivo: string) =>
    NextResponse.redirect(
      new URL(`/afiliados/demo-indisponivel?motivo=${motivo}`, origin),
      { headers: SEM_CACHE },
    );

  const limit = rateLimit(`afiliado-demo:${getClientIp(req)}`, 20, 60_000);
  if (!limit.ok) return indisponivel("limite");

  const { token } = await params;
  const result = await enterAffiliateDemo(prisma, { token });
  if (!result.ok) return indisponivel(result.reason);

  await logCommercialEvent({
    tenantId: ANNOUNCEMENT_OWNER.tenantId,
    space: ANNOUNCEMENT_OWNER.space,
    type: "saas.affiliate_demo_used",
    message: "Afiliado entrou na demonstração do LegisPro.",
    metadata: { codeId: result.codeId },
  });
  return NextResponse.redirect(result.redirectUrl, { headers: SEM_CACHE });
}
