/**
 * GET /api/painel/precifica/historico-precos?page=1&pageSize=20 — histórico
 * de versões de preço de serviço DO ESPAÇO ATIVO, paginado (Configurações →
 * Precificação, §8-10). Admin-only.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listAllPriceVersions } from "@/lib/precifica/versioning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PAGE_SIZE = 100;

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const params = req.nextUrl.searchParams;
    const page = Math.max(1, Number(params.get("page")) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(params.get("pageSize")) || 20),
    );
    const result = await listAllPriceVersions(page, pageSize);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
