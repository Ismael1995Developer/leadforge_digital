/**
 * POST /api/painel/whatsapp/[account]/chats/delete — apaga uma conversa do
 * cache local (não apaga no WhatsApp): { jid }.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as { jid?: string };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ ok: boolean }>(`/sessions/${account}/chats/delete`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid }),
    }),
  );
}
