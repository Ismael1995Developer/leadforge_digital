/**
 * GET /api/public/ferramentas/bio-instagram/[token] — status da geração +
 * bios completas quando já houver pagamento aprovado (ver
 * bio-instagram/repository.ts getGenerationView). Público, sem auth.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { getGenerationView } from "@/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const view = await getGenerationView(token);
    return NextResponse.json(view);
  } catch (error) {
    return handleApiError(error);
  }
}
