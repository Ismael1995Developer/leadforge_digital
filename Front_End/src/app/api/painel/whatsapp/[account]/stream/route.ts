/**
 * GET /api/painel/whatsapp/[account]/stream — proxy SSE do gateway para o browser.
 * Mantém o gateway interno e reaproveita a autenticação do next-auth. O sinal de
 * abort da requisição é propagado ao gateway, encerrando a assinatura ao fechar.
 */

import { type NextRequest, NextResponse } from "next/server";
import { assertAccountAccess } from "@backend/lib/whatsapp/guard";
import { handleApiError } from "@backend/lib/api";
import { gwStream } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;

  let sessionId: string;
  try {
    const ctx = await assertAccountAccess(account);
    sessionId = ctx.account;
  } catch (error) {
    return handleApiError(error);
  }

  let upstream: Response;
  try {
    upstream = await gwStream(`/sessions/${sessionId}/events`, req.signal);
  } catch {
    return NextResponse.json(
      { error: "Gateway indisponível." },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: "Gateway indisponível." },
      { status: 502 },
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
