/**
 * GET /api/public/social-publications/media/:jobId/:mediaId?token=&exp= —
 * único jeito da Meta/n8n buscarem a mídia de um post sem sessão de
 * navegador (a rota do calendário exige `requireAuth()`, inalcançável pelo
 * n8n). Protegida por HMAC com expiração curta (ver media-token.ts) — NUNCA
 * uma URL pública permanente. Sem cookie/CSRF: rota deliberadamente pública,
 * autenticada só pela assinatura na querystring.
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { readUpload } from "@backend/lib/uploads/storage";
import { verifyMediaAccess } from "@backend/lib/social-publications/media-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ jobId: string; mediaId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { jobId, mediaId } = await params;
  const token = req.nextUrl.searchParams.get("token");
  const expRaw = req.nextUrl.searchParams.get("exp");
  const secret = process.env.SOCIAL_MEDIA_URL_SECRET;

  if (!secret || !token || !expRaw) {
    return NextResponse.json({ error: "Acesso inválido." }, { status: 403 });
  }
  const exp = Number(expRaw);
  if (
    !Number.isFinite(exp) ||
    !verifyMediaAccess({ jobId, mediaId, token, exp, secret })
  ) {
    return NextResponse.json(
      { error: "Acesso inválido ou expirado." },
      { status: 403 },
    );
  }

  const job = await prisma.socialPublicationJob.findUnique({
    where: { id: jobId },
    select: { postId: true },
  });
  if (!job) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }

  // Reconfirma o vínculo mídia↔post no banco (o HMAC já garante que o token
  // foi emitido pra este par, mas a relação pode ter mudado desde então —
  // ex.: mídia removida do post).
  const media = await prisma.contentPostMedia.findFirst({
    where: { id: mediaId, postId: job.postId },
    select: { filePath: true, mimeType: true },
  });
  if (!media) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }

  const buf = await readUpload(media.filePath);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": media.mimeType,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=1800",
    },
  });
}
