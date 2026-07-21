/**
 * GET /api/painel/precifica/historico-precos — histórico global de versões
 * de preço de serviço (Configurações → Precificação, §8-10). Admin-only.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listAllPriceVersions } from "@/lib/precifica/versioning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const versions = await listAllPriceVersions();
    return NextResponse.json({ versions });
  } catch (error) {
    return handleApiError(error);
  }
}
