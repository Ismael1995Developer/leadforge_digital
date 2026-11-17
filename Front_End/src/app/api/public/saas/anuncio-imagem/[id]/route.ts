/**
 * GET /api/public/saas/anuncio-imagem/[id] — imagem de um anúncio NO AR
 * (Feature-038.4). Rota pública de propósito: a landing do LegisPro e a página
 * de contratar mostram o anúncio. Só imagem raster (PNG, JPG, WebP), servida com
 * `nosniff` e CSP restrita; anúncio em rascunho, pausado, vencido ou apagado
 * responde 404 (a imagem não vaza antes de ir ao ar). Cache curto.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { getClientIp } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { getPublicAnnouncementImage } from "@backend/lib/saas-announcements/repository";
import { announcementIdSchema } from "@backend/lib/saas-announcements/validation";
import { logoServingHeaders } from "@backend/lib/uploads/logo-image";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () =>
  new NextResponse(null, {
    status: 404,
    headers: { "Cache-Control": "public, s-maxage=30" },
  });

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const limit = rateLimit(
    `saas-anuncio-imagem:${getClientIp(req)}`,
    120,
    60_000,
  );
  if (!limit.ok) {
    return new NextResponse(null, {
      status: 429,
      headers: {
        "Retry-After": String(limit.retryAfterSeconds),
        "Cache-Control": "no-store",
      },
    });
  }
  const parsed = announcementIdSchema.safeParse((await params).id);
  if (!parsed.success) return notFound();
  try {
    const image = await getPublicAnnouncementImage(prisma, parsed.data);
    if (!image) return notFound();
    const buf = await readUpload(image.path);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        ...logoServingHeaders(image.mime),
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      },
    });
  } catch {
    return notFound();
  }
}
