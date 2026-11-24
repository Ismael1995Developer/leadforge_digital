/**
 * Sites autorizados a incorporar a lista de espera (Feature-058.5). Pública de
 * propósito (o middleware a consulta para montar o `frame-ancestors` da página
 * de embed). Devolve SÓ as origens https que o Master cadastrou na lista aberta;
 * lista inexistente, em rascunho ou fechada responde vazio, igual.
 */

import { NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { getEmbedOrigins } from "@backend/lib/saas-waitlist/embed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  let origins: string[] = [];
  try {
    origins = await getEmbedOrigins(prisma, slug);
  } catch {
    origins = [];
  }
  return NextResponse.json(
    { origins },
    { headers: { "Cache-Control": "no-store" } },
  );
}
