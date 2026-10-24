/**
 * PUT /api/painel/whatsapp/[account]/chats/name — define (ou remove, com
 * name: "") um nome customizado para a conversa: { jid, name }.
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
    name?: string;
  };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ chat: WaChat }>(`/sessions/${account}/chats/name`, {
      method: "PUT",
      body: JSON.stringify({ jid: body.jid, name: body.name ?? "" }),
    }),
  );
}
