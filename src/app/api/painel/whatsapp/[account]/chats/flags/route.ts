/**
 * PUT /api/painel/whatsapp/[account]/chats/flags — silencia/fixa/arquiva uma
 * conversa: { jid, muted?, pinned?, archived? }.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import type { WaChat } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    jid?: string;
    muted?: boolean;
    pinned?: boolean;
    archived?: boolean;
  };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ chat: WaChat }>(`/sessions/${account}/chats/flags`, {
      method: "PUT",
      body: JSON.stringify({
        jid: body.jid,
        muted: body.muted,
        pinned: body.pinned,
        archived: body.archived,
      }),
    }),
  );
}
