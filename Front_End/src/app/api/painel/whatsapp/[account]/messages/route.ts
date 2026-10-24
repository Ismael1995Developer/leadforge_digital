/**
 * GET /api/painel/whatsapp/[account]/messages?jid=&limit=&before= — histórico
 * de uma conversa. Lê do Postgres (espelho durável, sem limite de histórico)
 * em vez do cache do gateway — ver Back_end/src/lib/whatsapp/sync/repository.ts.
 *
 * `before` (epoch em segundos) devolve a página anterior a esse instante —
 * usado pelo "carregar mensagens anteriores" da conversa.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { listMessages } from "@backend/lib/whatsapp/sync/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Teto por página — protege o painel de um `limit` absurdo na query. */
const MAX_LIMIT = 500;

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const jid = req.nextUrl.searchParams.get("jid") ?? "";
  const limit = Math.min(
    Number(req.nextUrl.searchParams.get("limit") ?? "50") || 50,
    MAX_LIMIT,
  );
  const before = Number(req.nextUrl.searchParams.get("before")) || undefined;
  return guardAndRun(account, async ({ account }) => ({
    messages: await listMessages(account, jid, limit, before),
  }));
}
