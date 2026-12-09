/**
 * GET /api/public/saas/legispro/videos — vídeos publicados da landing.
 * Sem sessão, sem dado de escritório. Lista vazia se não houver vídeo ou se
 * a tabela ainda não existir. Nunca inventa depoimento.
 */

import { NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { listPublicLandingVideos } from "@backend/lib/saas-catalog/landing-videos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHE_OK = "public, s-maxage=300, stale-while-revalidate=600";

export async function GET() {
  try {
    const videos = await listPublicLandingVideos(prisma);
    return NextResponse.json(
      { videos },
      { headers: { "Cache-Control": CACHE_OK } },
    );
  } catch {
    return NextResponse.json(
      { videos: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
