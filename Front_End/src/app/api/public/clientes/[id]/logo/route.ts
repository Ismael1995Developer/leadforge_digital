/**
 * GET /api/public/clientes/[id]/logo — serve o logo do cliente (sem
 * autenticação). Mesmo padrão de `/api/marca/[space]/logo` (Space) e de
 * `/api/public/clientes/[id]/case-imagem`: usado dentro de `<img>` em
 * e-mail de proposta/contrato/cobrança, onde não há sessão pra ler.
 *
 * Isolamento: `getClientLogoForEmbedding` filtra por tenant + soft-delete —
 * NUNCA por espaço (não há espaço ativo sem sessão). O `id` (cuid,
 * imprevisível) é a própria fronteira de acesso; o que se expõe é só a
 * imagem que a própria conta escolheu publicar, nada sensível.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;

  const dataUri = await getClientLogoForEmbedding(id);
  if (!dataUri) {
    return new NextResponse(null, { status: 404 });
  }

  const match = dataUri.match(/^data:(image\/[^;]+);base64,(.+)$/);
  if (!match) {
    return new NextResponse(null, { status: 404 });
  }

  const [, mime, b64] = match;
  const buffer = Buffer.from(b64, "base64");

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
