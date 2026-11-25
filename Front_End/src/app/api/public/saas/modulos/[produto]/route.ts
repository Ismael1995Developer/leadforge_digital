/**
 * GET /api/public/saas/modulos/[produto]
 *
 * Leitura pública do catálogo de módulos. Só entra o que está visível e
 * publicado ou em breve. Preço de teste, custo e margem não saem. A
 * contratação não é habilitada por esta resposta.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { rateLimit } from "@backend/lib/rate-limit";
import { listPublicMarketplaceModules } from "@backend/lib/saas-marketplace/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRODUCTS = ["erp_juridico", "leadforge_flow"] as const;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ produto: string }> },
) {
  const { produto } = await params;
  if (!PRODUCTS.includes(produto as (typeof PRODUCTS)[number])) {
    return NextResponse.json(
      { error: "Produto não encontrado." },
      { status: 404 },
    );
  }
  const limit = rateLimit(
    `saas-modulos-publicos:${getClientIp(req)}`,
    60,
    60_000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas consultas. Tente novamente em instantes." },
      { status: 429 },
    );
  }
  try {
    const items = await listPublicMarketplaceModules(prisma, produto);
    return NextResponse.json(
      { items },
      { headers: { "Cache-Control": "public, s-maxage=60" } },
    );
  } catch {
    return NextResponse.json(
      { items: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
