/**
 * GET /api/public/saas/anuncios/[produto]?posicao=LANDING|PLANS|UPGRADE|SITE —
 * anúncios PÚBLICOS de um produto SaaS (Feature-038.4), para a landing, as
 * páginas de contratar e (Feature-044, `SITE`) todas as páginas do site.
 *
 * Rota pública DE PROPÓSITO (sem sessão; a landing do LegisPro mora em outro
 * domínio). Por isso: só leitura; só produto e posição de listas fechadas; só
 * anúncios NO AR, sem segmentação por pacote (o visitante não tem plano) e com
 * a posição marcada; a resposta é o DTO público (sem autor, datas, status,
 * segmentação nem HTML cru: só o documento isolado `frameHtml`); limite por IP
 * e cache curto.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { getClientIp } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { parsePublicPosition } from "@backend/lib/saas-announcements/media";
import { listPublicAnnouncements } from "@backend/lib/saas-announcements/repository";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PUBLIC_PRODUCTS: readonly SaasProductKey[] = [
  "erp_juridico",
  "leadforge_flow",
];

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ produto: string }> },
) {
  const { produto } = await params;
  const position = parsePublicPosition(req.nextUrl.searchParams.get("posicao"));
  if (!PUBLIC_PRODUCTS.includes(produto as SaasProductKey) || !position) {
    return NextResponse.json(
      { error: "Não encontrado." },
      { status: 404, headers: { "Cache-Control": "public, s-maxage=300" } },
    );
  }
  const limit = rateLimit(
    `saas-anuncios-publicos:${getClientIp(req)}`,
    60,
    60_000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas consultas. Tente novamente em instantes." },
      {
        status: 429,
        headers: {
          "Retry-After": String(limit.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      },
    );
  }
  try {
    const items = await listPublicAnnouncements(prisma, {
      productKey: produto as SaasProductKey,
      position,
    });
    return NextResponse.json(
      { items },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      },
    );
  } catch {
    return NextResponse.json(
      { items: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
