/**
 * GET /api/public/ferramentas/bio-instagram/[token] — bios completas de uma
 * geração real (só existe depois de paga — ver bio-instagram/repository.ts
 * getGenerationView). Público, sem auth.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { getGenerationView } from "@backend/lib/bio-instagram/repository";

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
