/**
 * GET /api/painel/whatsapp/[account]/media?mid= — repassa a mídia de uma
 * mensagem (baixada sob demanda pelo gateway) ao browser.
 */

import { type NextRequest, NextResponse } from "next/server";
import { assertAccountAccess } from "@backend/lib/whatsapp/guard";
import { handleApiError } from "@backend/lib/api";
import { gwRaw } from "@backend/lib/whatsapp/gateway";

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

  const mid = req.nextUrl.searchParams.get("mid") ?? "";
  if (!mid) {
    return NextResponse.json({ error: "mid obrigatório" }, { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await gwRaw(
      `/sessions/${sessionId}/media?mid=${encodeURIComponent(mid)}`,
      req.signal,
    );
  } catch {
    return NextResponse.json(
      { error: "Gateway indisponível." },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: "Mídia indisponível." },
      { status: upstream.status || 502 },
    );
  }

  const headers = new Headers();
  const ct = upstream.headers.get("content-type");
  if (ct) headers.set("Content-Type", ct);
  const cd = upstream.headers.get("content-disposition");
  if (cd) headers.set("Content-Disposition", cd);
  headers.set("Cache-Control", "private, max-age=3600");
  return new Response(upstream.body, { status: 200, headers });
}
