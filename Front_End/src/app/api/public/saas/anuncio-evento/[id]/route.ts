/**
 * POST /api/public/saas/anuncio-evento/[id] — conta uma impressão ou um clique
 * do anúncio (Feature-038.4). Pública de propósito (a landing e o painel do
 * cliente chamam). Só incrementa um contador do dia: sem IP, sem usuário, sem
 * organização. Anúncio que não está no ar não conta. Limite por IP; nunca
 * devolve dado do anúncio.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { getClientIp } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { ANNOUNCEMENT_EVENTS } from "@backend/lib/saas-announcements/media";
import { recordAnnouncementEvent } from "@backend/lib/saas-announcements/repository";
import { announcementIdSchema } from "@backend/lib/saas-announcements/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ type: z.enum(ANNOUNCEMENT_EVENTS) }).strict();
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const limit = rateLimit(
    `saas-anuncio-evento:${getClientIp(req)}`,
    120,
    60_000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { ok: false },
      {
        status: 429,
        headers: {
          ...NO_STORE,
          "Retry-After": String(limit.retryAfterSeconds),
        },
      },
    );
  }
  const id = announcementIdSchema.safeParse((await params).id);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!id.success || !body.success) {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }
  await recordAnnouncementEvent(prisma, id.data, body.data.type);
  // 204 também para anúncio fora do ar: o chamador não aprende o que existe.
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
